import { createHash } from "node:crypto";
import type { OrderStatus, Prisma, PrismaClient } from "@/generated/prisma/client";
import { assertPermission } from "@/lib/server/authorization";
import type { AuthUser } from "@/lib/server/session";
import { AppError } from "@/lib/server/errors";
import { BundleExpansionChanged } from "@/modules/sales/service";
import type { z } from "zod";
import type { OrderTransition } from "./schema";

export type Actor = AuthUser | undefined | null;
export type Tx = Prisma.TransactionClient;
type State = { orderId: string; revision: number; status: OrderStatus };

export function operation<T extends { requestId: string }, R extends State = State>(
  prisma: PrismaClient, actor: Actor, raw: unknown, schema: z.ZodType<T>, action: string,
  run: (tx: Tx, input: T, user: AuthUser) => Promise<R>,
) {
  assertPermission(actor, "orders:manage");
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "ตรวจสอบข้อมูลออร์เดอร์");
  const input = parsed.data;
  const { requestId } = input;
  const fingerprint = createHash("sha256").update(JSON.stringify({ action, input })).digest("hex");
  const attempt = () => prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${"order:" + requestId}, 0))`;
    const prior = await tx.orderOperation.findUnique({ where: { requestId } });
    if (prior) {
      if (prior.actorId !== actor.id || prior.fingerprint !== fingerprint || prior.action !== action) {
        throw new AppError("CONFLICT", "คำขอนี้ใช้กับรายการอื่นแล้ว");
      }
      return prior.result as unknown as R;
    }
    const result = await run(tx, input, actor);
    const snapshot = action === "ORDER_CONFIRMED"
      ? await tx.order.findUniqueOrThrow({ where: { id: result.orderId }, select: { quote: true, quoteExpiresAt: true } })
      : undefined;
    await tx.orderOperation.create({ data: {
      acceptedQuote: snapshot ? { quote: snapshot.quote, expiresAt: snapshot.quoteExpiresAt!.toISOString() } : undefined,
      requestId, fingerprint, actorId: actor.id, orderId: result.orderId, action,
      result: JSON.parse(JSON.stringify(result)) as Prisma.InputJsonObject,
    } });
    await tx.auditLog.create({ data: {
      entityId: result.orderId, entityType: "Order", actorId: actor.id, action,
      metadata: { requestId, revision: result.revision, status: result.status },
    } });
    return result;
  }, { timeout: 15000 });
  return retryExpansion(attempt);
}

export async function retryExpansion<T>(attempt: () => Promise<T>) {
  for (let i = 0; ; i++) {
    try { return await attempt(); }
    catch (err) {
      if (!(err instanceof BundleExpansionChanged)) throw err;
      if (i >= 2) throw new AppError("CONFLICT", "ชุดสินค้าเปลี่ยน กรุณาโหลดใหม่");
    }
  }
}

export async function lockOrder(tx: Tx, input: OrderTransition) {
  const { orderId: id, revision } = input;
  await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR NO KEY UPDATE`;
  const order = await tx.order.findUnique({
    where: { id }, include: {
      items: { orderBy: { productId: "asc" } },
      reservations: { where: { status: "ACTIVE" }, orderBy: { productId: "asc" } },
    },
  });
  if (!order) throw new AppError("NOT_FOUND", "ไม่พบออร์เดอร์");
  if (order.revision !== revision || order.status === "COMPLETED" || order.status === "CANCELLED") {
    throw new AppError("CONFLICT", "สถานะออร์เดอร์เปลี่ยนแล้ว กรุณาโหลดใหม่");
  }
  return order;
}

export function state(order: { id: string; status: OrderStatus; revision: number }): State {
  return { orderId: order.id, status: order.status, revision: order.revision };
}
