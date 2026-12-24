import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { AppError } from "@/lib/server/errors";
import { assertPermission } from "@/lib/server/authorization";
import { lockProducts } from "@/modules/inventory/locks";
import { type Actor, lockOrder, operation, retryExpansion, state } from "./operations";
import { getBangkokDateString, getBangkokDayRange } from "@/lib/time";
import { checkoutSaleInTransaction, lockCheckoutRequest, prepareCart } from "@/modules/sales/service";
import { orderCart, requireAllocation, reserve, snapshot } from "./reservation";
import { confirmSchema, draftSchema, fulfillSchema, transitionSchema } from "./schema";

export async function createOrder(prisma: PrismaClient, actor: Actor, raw: unknown) {
  return operation(prisma, actor, raw, draftSchema, "ORDER_CREATED", (tx, input, user) =>
    createDraftInTransaction(tx, input, user.id, "STORE"));
}

export async function createDraftInTransaction(tx: Prisma.TransactionClient,
  input: ReturnType<typeof draftSchema.parse>, actorId: string, channel: "STORE" | "LINE",
  expectedSkus?: Map<string, string>) {
    const ids = input.items.map(i => i.productId);
    await lockProducts(tx, ids);
    const products = await tx.product.findMany({ where: { id: { in: ids }, active: true },
      select: { id: true, sku: true, name: true } });
    if (products.length !== ids.length) throw new AppError("CONFLICT", "มีสินค้าที่ไม่พร้อมรับออร์เดอร์");
    if (expectedSkus && products.some(p => expectedSkus.get(p.id) !== p.sku)) {
      throw new AppError("CONFLICT", "รหัสสินค้าเปลี่ยนแล้ว");
    }
    const pickupAt = new Date(input.pickupAt);
    if (pickupAt.getTime() <= Date.now()) throw new AppError("VALIDATION_ERROR", "เวลานัดต้องอยู่ในอนาคต");
    const order = await tx.order.create({ data: {
      orderNo: "B-" + randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase(),
      pickupAt, channel, createdById: actorId,
      items: { create: input.items.map(item => {
        const p = products.find(p => p.id === item.productId)!;
        return { ...item, skuSnapshot: p.sku, nameSnapshot: p.name };
      }) },
    } });
    return state(order);
}

export async function cancelOrder(prisma: PrismaClient, actor: Actor, raw: unknown) {
  assertPermission(actor, "orders:cancel");
  return operation(prisma, actor, raw, transitionSchema, "ORDER_CANCELLED", async (tx, input) => {
    const order = await lockOrder(tx, input);
    if (order.reservations.length) {
      await lockProducts(tx, order.reservations.map(r => r.productId));
      await tx.stockReservation.updateMany({ where: { orderId: order.id, status: "ACTIVE" },
        data: { status: "RELEASED", endedAt: new Date() } });
    }
    return state(await tx.order.update({ where: { id: order.id },
      data: { status: "CANCELLED", revision: { increment: 1 } } }));
  });
}

export async function previewOrder(prisma: PrismaClient, actor: Actor, orderId: string) {
  assertPermission(actor, "orders:manage");
  if (!orderId || typeof orderId !== "string") throw new AppError("VALIDATION_ERROR", "ระบุออร์เดอร์");
  return retryExpansion(() => prisma.$transaction(async tx => {
    const items = await tx.orderItem.findMany({ where: { orderId }, orderBy: { productId: "asc" },
      select: { productId: true, qty: true } });
    if (!items.length) throw new AppError("NOT_FOUND", "ไม่พบออร์เดอร์");
    return snapshot(await prepareCart(tx, items));
  }));
}

export async function confirmOrder(prisma: PrismaClient, actor: Actor, raw: unknown) {
  return operation(prisma, actor, raw, confirmSchema, "ORDER_CONFIRMED", async (tx, input) => {
    const order = await lockOrder(tx, input);
    const cart = await orderCart(tx, order, true);
    const quote = snapshot(cart);
    if (input.expectedQuote && input.expectedQuote !== quote.fingerprint) {
      throw new AppError("PRICE_CHANGED", "ยอดเสนอเปลี่ยน กรุณาตรวจสอบอีกครั้ง");
    }
    const today = getBangkokDateString();
    const pickupDay = getBangkokDateString(order.pickupAt);
    if (today > pickupDay && (!order.lateApprovedAt || getBangkokDateString(order.lateApprovedAt) !== today)) {
      throw new AppError("CONFLICT", "ผู้จัดการต้องยืนยันการรับล่าช้าของวันนี้ก่อนเสนอราคาใหม่");
    }
    const quoteExpiresAt = getBangkokDayRange(today > pickupDay ? today : pickupDay).endUtcExclusive;
    await reserve(tx, order, cart, true);
    return state(await tx.order.update({ where: { id: order.id }, data: {
      status: "CONFIRMED", revision: { increment: 1 }, quoteExpiresAt,
      quote: JSON.parse(JSON.stringify(quote)) as Prisma.InputJsonObject,
    } }));
  });
}

export async function allocateOrder(prisma: PrismaClient, actor: Actor, raw: unknown) {
  return operation(prisma, actor, raw, transitionSchema, "ORDER_ALLOCATED", async (tx, input) => {
    const order = await lockOrder(tx, input);
    if (order.status !== "CONFIRMED" || order.reservations.length) {
      throw new AppError("CONFLICT", "ออร์เดอร์นี้ไม่อยู่ในสถานะรอจัดจอง");
    }
    await reserve(tx, order, await orderCart(tx, order), false);
    return state(await tx.order.update({ where: { id: order.id }, data: { revision: { increment: 1 } } }));
  });
}

export async function readyOrder(prisma: PrismaClient, actor: Actor, raw: unknown) {
  return operation(prisma, actor, raw, transitionSchema, "ORDER_READY", async (tx, input) => {
    const order = await lockOrder(tx, input);
    if (order.status !== "CONFIRMED") throw new AppError("CONFLICT", "ต้องยืนยันออร์เดอร์ก่อน");
    requireAllocation(order, await orderCart(tx, order));
    // Keep the first READY transition authoritative even after delivery records expire.
    if (order.channel === "LINE" && !await tx.orderOperation.findFirst({
      where: { orderId: order.id, action: "ORDER_READY" }, select: { requestId: true },
    })) {
      await tx.lineNotice.create({ data: { orderId: order.id, retryKey: randomUUID() } });
    }
    return state(await tx.order.update({ where: { id: order.id }, data: {
      status: "READY", revision: { increment: 1 },
    } }));
  });
}

export async function approveLateOrder(prisma: PrismaClient, actor: Actor, raw: unknown) {
  assertPermission(actor, "orders:cancel");
  return operation(prisma, actor, raw, transitionSchema, "ORDER_LATE_APPROVED", async (tx, input) => {
    const order = await lockOrder(tx, input);
    if (order.pickupAt.getTime() >= Date.now()) {
      throw new AppError("CONFLICT", "ออร์เดอร์นี้ยังไม่ถึงเวลาตรวจรับล่าช้า");
    }
    return state(await tx.order.update({ where: { id: order.id }, data: {
      lateApprovedAt: new Date(), revision: { increment: 1 },
    } }));
  });
}

export async function fulfillOrder(prisma: PrismaClient, actor: Actor, raw: unknown) {
  return operation(prisma, actor, raw, fulfillSchema, "ORDER_FULFILLED", async (tx, input, user) => {
    const requestId = "pickup:" + input.requestId;
    await lockCheckoutRequest(tx, requestId);
    const shifts = await tx.$queryRaw<{id: string}[]>`
      SELECT id FROM "Shift" WHERE "cashierId" = ${user.id} AND status = 'OPEN' ORDER BY id FOR UPDATE`;
    if (!shifts.length) throw new AppError("CONFLICT", "กรุณาเปิดกะของตนเองก่อนส่งมอบ");
    const order = await lockOrder(tx, input);
    if (order.status !== "READY") throw new AppError("CONFLICT", "ออร์เดอร์ยังไม่พร้อมรับ");
    const cart = await orderCart(tx, order);
    if (order.pickupAt.getTime() < Date.now() &&
        (!order.lateApprovedAt || getBangkokDateString(order.lateApprovedAt) !== getBangkokDateString())) {
      throw new AppError("CONFLICT", "เลยเวลานัด กรุณาให้ผู้จัดการตรวจสอบ");
    }
    requireAllocation(order, cart);
    await tx.stockReservation.updateMany({ where: { orderId: order.id, status: "ACTIVE" },
      data: { status: "CONSUMED", endedAt: new Date() } });
    const receipt = await checkoutSaleInTransaction(tx, user, {
      requestId, cashReceivedMinor: input.cashReceivedMinor,
      items: cart.preparedLines.map(l => ({ productId: l.productId, qty: l.qty, expectedPriceMinor: l.unitPriceMinor })),
      expectedDiscountMinor: cart.pricing.discountTotalMinor,
    }, cart);
    const updated = await tx.order.update({ where: { id: order.id }, data: {
      status: "COMPLETED", saleId: receipt.saleId, revision: { increment: 1 },
    } });
    return { ...state(updated), receipt };
  });
}
