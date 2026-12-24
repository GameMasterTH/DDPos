import { createHash } from "node:crypto";
import type { Prisma, PrismaClient, ProductionStatus } from "@/generated/prisma/client";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import type { z } from "zod";

type Result = { batchId: string; status: ProductionStatus };
type Change = Result & { metadata: Prisma.InputJsonObject };
export type Actor = AuthUser | null | undefined;
export type Tx = Prisma.TransactionClient;

export async function productionOperation<T extends { requestId: string }>(
  prisma: PrismaClient, actor: Actor, raw: unknown, schema: z.ZodType<T>, action: string,
  apply: (tx: Tx, input: T, user: AuthUser) => Promise<Change>,
): Promise<Result> {
  assertPermission(actor, "production:manage");
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "ตรวจสอบข้อมูลรอบผลิตและจำนวนอีกครั้ง");
  const input = parsed.data;
  const fingerprint = createHash("sha256").update(JSON.stringify({ action, input })).digest("hex");
  const { requestId } = input;
  return prisma.$transaction(async (tx) => {
    // Serialize retries before any batch or inventory locks. The unique row
    // persists the original outcome even after the batch has advanced.
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${"production:" + requestId}, 0))`;
    const existing = await tx.productionOperation.findUnique({ where: { requestId } });
    if (existing) {
      if (existing.actorId !== actor.id || existing.action !== action || existing.fingerprint !== fingerprint) {
        throw new AppError("CONFLICT", "รหัสคำขอนี้ถูกใช้กับรายการอื่นแล้ว");
      }
      return { batchId: existing.batchId, status: existing.resultStatus };
    }
    const { batchId, status, metadata } = await apply(tx, input, actor);
    await tx.productionOperation.create({
      data: { requestId, action, actorId: actor.id, fingerprint, batchId, resultStatus: status },
    });
    await tx.auditLog.create({
      data: { actorId: actor.id, entityType: "ProductionBatch", entityId: batchId, action, metadata },
    });
    return { batchId, status };
  });
}

export async function lockBatch(tx: Tx, id: string, expected: ProductionStatus) {
  const rows = await tx.$queryRaw<{ status: ProductionStatus }[]>`
    SELECT status FROM "ProductionBatch" WHERE id = ${id} FOR NO KEY UPDATE
  `;
  if (!rows.length) throw new AppError("NOT_FOUND", "ไม่พบรอบผลิต");
  if (rows[0].status !== expected) throw new AppError("CONFLICT", "สถานะรอบผลิตเปลี่ยนแล้ว");
  return tx.productionBatch.findUniqueOrThrow({
    where: { id }, include: { items: true, recipe: { select: { productId: true } } },
  });
}
