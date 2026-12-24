import { createHash } from "node:crypto";
import { AppError } from "@/lib/server/errors";
import { lockCartStock, priceCart, type PreparedCart } from "@/modules/sales/service";
import type { lockOrder, Tx } from "./operations";

type Locked = Awaited<ReturnType<typeof lockOrder>>;
type Quote = { lines: PreparedCart["preparedLines"]; pricing: PreparedCart["pricing"] };

export function snapshot(cart: PreparedCart) {
  const quote = { lines: cart.preparedLines, pricing: cart.pricing };
  return { ...quote, fingerprint: createHash("sha256").update(JSON.stringify(quote)).digest("hex") };
}

function composition(lines: Awaited<ReturnType<typeof lockCartStock>>["lines"]) {
  return JSON.stringify(lines.map(line => [
    line.productId, line.skuSnapshot, line.qty, line.unitNameSnapshot, line.orderRevision ?? 0,
    line.bundleComponentsSnapshot?.map(c => [c.productId, c.skuSnapshot, c.qty, c.orderRevision ?? 0]),
  ]));
}

export async function orderCart(tx: Tx, order: Locked, fresh = false) {
  const cart = await lockCartStock(tx, order.items.map(({ productId, qty }) => ({ productId, qty })),
    order.reservations.map(r => r.productId), order.id);
  const quote = order.quote as unknown as Quote | null;
  const valid = quote !== null && order.quoteExpiresAt !== null && order.quoteExpiresAt.getTime() > Date.now();
  if (fresh) {
    if (valid && composition(quote.lines) === composition(cart.lines)) {
      throw new AppError("CONFLICT", "ใบเสนอราคาเดิมยังมีผล");
    }
    return priceCart(tx, cart);
  }
  if (!valid) {
    throw new AppError("PRICE_CHANGED", "กรุณายืนยันราคาใหม่ ใบเสนอราคาหมดอายุ");
  }
  if (composition(quote.lines) !== composition(cart.lines)) {
    throw new AppError("CONFLICT", "สินค้าในชุดหรือ SKU เปลี่ยน กรุณายืนยันใหม่");
  }
  // Only use the server snapshot from this locked order. Stock still comes
  // from the freshly locked current physical expansion.
  return { ...cart.stock, preparedLines: quote.lines, pricing: quote.pricing };
}

export function requireAllocation(order: Locked, cart: PreparedCart) {
  if (!order.reservations.length || order.reservations.length !== cart.stockDecrementPlan.size ||
      order.reservations.some(r => r.qty !== cart.stockDecrementPlan.get(r.productId) ||
        (cart.stockByProduct.get(r.productId) ?? 0) < r.qty)) {
    throw new AppError("CONFLICT", "ต้องจัดจองสินค้าให้ครบทั้งออร์เดอร์");
  }
}

export async function reserve(tx: Tx, order: Locked, cart: PreparedCart, allowDemand: boolean) {
  const needs = [...cart.stockDecrementPlan.entries()];
  if (needs.some(([id, qty]) => qty > (cart.stockByProduct.get(id) ?? 0))) {
    if (allowDemand && !order.reservations.length) return;
    throw new AppError("OUT_OF_STOCK", "สินค้าไม่เพียงพอ จึงคงยอดจองเดิมไว้");
  }
  if (order.reservations.length) {
    await tx.stockReservation.updateMany({ where: { orderId: order.id, status: "ACTIVE" },
      data: { status: "RELEASED", endedAt: new Date() } });
  }
  const holds = await tx.stockReservation.createManyAndReturn({ data: needs.map(([productId, qty]) => ({
    orderId: order.id, productId, qty, revision: order.revision + 1,
  })), select: { id: true, productId: true } });
  const holdIds = new Map(holds.map(h => [h.productId, h.id]));
  const itemIds = new Map(order.items.map(item => [item.productId, item.id]));
  await tx.reservationLine.createMany({ data: cart.preparedLines.flatMap(line =>
    (line.bundleComponentsSnapshot ?? [line]).map(part => ({
      reservationId: holdIds.get(part.productId)!, orderItemId: itemIds.get(line.productId)!, qty: part.qty,
    }))),
  });
}
