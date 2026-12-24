import { createHash } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { getBangkokDateString } from "@/lib/time";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import { activationId, lockCatalog } from "./valuation";

const opening = z.strictObject({
  requestId: z.string().uuid(),
  verified: z.literal(true),
  items: z.array(z.strictObject({
    productId: z.string().min(1), quantity: z.number().int().nonnegative().max(2147483647),
    valueMinor: z.string().regex(/^(0|[1-9]\d{0,18})$/).refine(v => v.length < 19 || v <= "9223372036854775807"),
  })).min(1),
});
export type Opening = z.input<typeof opening>;

export async function activateValuation(prisma: PrismaClient, actor: AuthUser | null, raw: unknown) {
  assertPermission(actor, "production:manage");
  const parsed = opening.safeParse(raw);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "ตรวจสอบจำนวนและมูลค่าเปิดทุกรายการ");
  const { requestId, items } = parsed.data;
  items.sort((a, b) => a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0);
  const fingerprint = createHash("sha256").update(JSON.stringify(items)).digest("hex");
  return prisma.$transaction(async tx => {
    await lockCatalog(tx);
    const where = { id: activationId };
    const previous = await tx.valuationActivation.findUnique({ where });
    if (previous) {
      if (previous.requestId === requestId && previous.actorId === actor.id && previous.fingerprint === fingerprint) {
        return previous.effectiveAt.toISOString();
      }
      throw new AppError("CONFLICT", "เปิดใช้ต้นทุนแล้ว");
    }
    const rows = await tx.$queryRaw<{id:string;stockQty:number}[]>`
      SELECT id, "stockQty" FROM "Product" WHERE NOT "isBundle" ORDER BY id FOR NO KEY UPDATE
    `;
    const totals = await tx.inventoryMovement.groupBy({ by: ["productId"], _sum: { delta: true } });
    const ledger = new Map(totals.map(r => [r.productId, r._sum.delta]));
    const byId = new Map(items.map(i => [i.productId, i]));
    if (rows.length !== items.length || rows.some(row => {
      const item = byId.get(row.id);
      return !item || item.quantity !== row.stockQty || (ledger.get(row.id) ?? 0) !== row.stockQty ||
        (!row.stockQty && item.valueMinor !== "0");
    })) throw new AppError("CONFLICT", "ยอดตรวจนับ ยอดในระบบ หรือยอดเคลื่อนไหวไม่ตรงกัน กรุณาตรวจสอบอีกครั้ง");
    const effectiveAt = new Date();
    const businessDate = getBangkokDateString(effectiveAt);
    await tx.valuationActivation.create({ data: {
      id: activationId, requestId, actorId: actor.id, fingerprint, effectiveAt,
      businessDate: new Date(businessDate + "T00:00:00Z"), basis: "INGREDIENT_ONLY", method: "MOVING_WEIGHTED_AVERAGE",
    } });
    await tx.productValuation.createMany({ data: items.map(item => ({
      activationId, productId: item.productId, openingQty: item.quantity,
      openingValueMinor: BigInt(item.valueMinor), totalValueMinor: BigInt(item.valueMinor),
    })) });
    await tx.auditLog.create({ data: {
      actorId: actor.id, entityType: "ValuationActivation", entityId: activationId,
      action: "VALUATION_ACTIVATED", metadata: { requestId, businessDate, count: items.length, effectiveAt: effectiveAt.toISOString() },
    } });
    return effectiveAt.toISOString();
  }, { timeout: 15000 });
}
