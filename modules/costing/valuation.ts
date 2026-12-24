import type { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/server/errors";
import { allocateCost } from "./calculator";

type Tx = Prisma.TransactionClient;
export const activationId = "FINISHED_GOODS";

// Serialize creation of physical SKUs with the opening count. Existing writers
// already serialize with the cutover by taking the same Product row locks.
export async function lockCatalog(tx: Tx) {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended('bakery:valuation', 0))`;
}

async function balance(tx: Tx, productId: string) {
  const current = await tx.productValuation.findUnique({
    where: { productId }, include: { activation: { select: { effectiveAt: true } }, product: { select: { stockQty: true } } },
  });
  if (!current) {
    if (await tx.valuationActivation.findUnique({ where: { id: activationId }, select: { id: true } })) {
      throw new AppError("CONFLICT", "ไม่พบยอดเปิดต้นทุนสินค้า");
    }
    return null;
  }
  if (current.activation.effectiveAt > new Date() || (!current.product.stockQty && current.totalValueMinor !== BigInt(0))) {
    throw new AppError("CONFLICT", "ตรวจสอบวันเริ่มใช้ต้นทุนและยอดคงเหลือ");
  }
  return current;
}

// Call under the Product lock, before changing quantity, once per physical SKU.
export async function withdrawValue(tx: Tx, productId: string, quantity: number) {
  const current = await balance(tx, productId);
  if (!current) return null;
  if (current.product.stockQty < quantity) throw new AppError("OUT_OF_STOCK", "สต็อกไม่เพียงพอ");
  const cost = allocateCost(current.totalValueMinor, BigInt(quantity), BigInt(current.product.stockQty));
  await tx.productValuation.update({ where: { productId }, data: { totalValueMinor: { decrement: cost } } });
  return cost;
}

export async function depositValue(tx: Tx, productId: string, cost: bigint | null) {
  const current = await balance(tx, productId);
  if (!current) return null;
  if (cost === null || cost < BigInt(0) || current.totalValueMinor + cost > BigInt("9223372036854775807")) {
    throw new AppError("CONFLICT", "ต้องระบุมูลค่าต้นทุนจริงที่ถูกต้อง");
  }
  await tx.productValuation.update({ where: { productId }, data: { totalValueMinor: { increment: cost } } });
  return cost;
}

// For additions without an original cost, price the whole addition once.
// Quantity may exceed the existing stock, unlike a withdrawal.
export async function depositAtAverage(
  tx: Tx, productId: string, quantity: number, manualValueMinor?: number,
) {
  const current = await balance(tx, productId);
  if (!current) return null;
  const units = BigInt(current.product.stockQty);
  if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new AppError("VALIDATION_ERROR", "จำนวนเพิ่มไม่ถูกต้อง");
  const amount = units > BigInt(0)
    ? (current.totalValueMinor * BigInt(quantity) + units / BigInt(2)) / units
    : manualValueMinor == null ? null : BigInt(manualValueMinor);
  return depositValue(tx, productId, amount);
}
