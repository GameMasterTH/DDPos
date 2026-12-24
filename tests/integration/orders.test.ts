import "dotenv/config";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuthUser } from "@/lib/server/session";
import { getOrdersWorkspace } from "@/modules/orders/queries";
import { adjustStock } from "@/modules/inventory/service";
import { voidSale } from "@/modules/sales/queries";
import { getBangkokDayRange } from "@/lib/time";
import { activateTestValuation } from "./fixtures";
import {
  allocateOrder, approveLateOrder, cancelOrder, confirmOrder, createOrder, fulfillOrder, previewOrder, readyOrder,
} from "@/modules/orders/service";
import { createPromotion, setBundleComponents, setPromotionActive } from "@/modules/promotions/service";
import { openShift } from "@/modules/shifts/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const testDbUrl = process.env.TEST_DATABASE_URL;
if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") {
  throw new Error("Order integration tests require isolated TEST_DATABASE_URL for ddpos_test.");
}
const databaseUrl = testDbUrl;
type DraftAttempt = Promise<PromiseSettledResult<Awaited<ReturnType<typeof createOrder>>>[]>;

function connectWorker() {
  const name = `order-draft-${randomUUID()}`;
  const url = new URL(databaseUrl);
  url.searchParams.set("application_name", name);
  return { name, db: createCliDb(url.href) };
}

async function waitForBlock(observer: PoolClient, application: string, blocker: number) {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    await observer.query("SELECT pg_stat_clear_snapshot()");
    const { rows: [waiting] } = await observer.query<{ pid: number }>(
      "SELECT pid FROM pg_stat_activity WHERE application_name = $1 AND $2 = ANY(pg_blocking_pids(pid))",
      [application, blocker],
    );
    if (waiting) return waiting.pid;
    await delay(20);
  }
  throw new Error(`Expected database lock contention for ${application}`);
}

describe("Pickup order drafts", () => {
  let db: CliDbHandle;
  let manager: AuthUser;
  let cashier: AuthUser;
  let categoryId: string;
  let product: { id: string; sku: string; name: string };

  beforeAll(async () => {
    db = createCliDb(databaseUrl);
    const { rows: [row] } = await db.pool.query<{ name: string }>("SELECT current_database() AS name");
    expect(row.name).toBe("ddpos_test");
  });

  afterAll(async () => db?.close());

  beforeEach(async () => {
    const { prisma } = db;
    const fixture = randomUUID();
    const select = { id: true, username: true, role: true } as const;
    manager = await prisma.user.create({
      data: { username: `order-m-${fixture}`, passwordHash: "unused-by-domain-fixture", role: "MANAGER" },
      select,
    });
    cashier = await prisma.user.create({
      data: { username: `order-c-${fixture}`, passwordHash: "unused-by-domain-fixture", role: "CASHIER" },
      select,
    });
    categoryId = await createCategoryFixture(prisma, fixture);
    product = await prisma.product.create({
      data: { sku: fixture, name: "Brownie", priceMinor: 1200, categoryId, stockQty: 0 },
      select: { id: true, sku: true, name: true },
    });
  });

  function request() {
    return {
      requestId: randomUUID(),
      pickupAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      items: [{ productId: product.id, qty: 4 }],
    };
  }

  async function stockAndSales() {
    const { prisma } = db;
    return {
      stock: await prisma.product.findUniqueOrThrow({
        where: { id: product.id }, select: { stockQty: true },
      }),
      reservations: await prisma.stockReservation.count(),
      movements: await prisma.inventoryMovement.count(),
      sales: await prisma.sale.count(),
      saleItems: await prisma.saleItem.count(),
      payments: await prisma.payment.count(),
      cashMovements: await prisma.cashMovement.count(),
    };
  }

  function transition(order: { orderId: string; revision: number }) {
    return { requestId: randomUUID(), orderId: order.orderId, revision: order.revision };
  }

  function activeHolds(orderId: string) {
    return db.prisma.stockReservation.findMany({
      where: { orderId, status: "ACTIVE" }, orderBy: { productId: "asc" },
    });
  }

  it.each(["MANAGER", "CASHIER"] as const)("lets a %s draft items that have zero stock without holding inventory", async role => {
    const { prisma } = db;
    const before = await stockAndSales();
    const input = request();
    const operator = role === "MANAGER" ? manager : cashier;
    const created = await createOrder(prisma, operator, input);
    expect(created).toMatchObject({ status: "PENDING", revision: expect.any(Number) });
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: created.orderId }, include: { items: true },
    });
    expect(order).toMatchObject({
      orderNo: expect.stringMatching(/\S/),
      pickupAt: new Date(input.pickupAt),
      status: "PENDING",
      revision: created.revision,
      createdById: operator.id,
      saleId: null,
      quote: null,
      quoteExpiresAt: null,
      items: [{ productId: product.id, qty: 4, skuSnapshot: product.sku, nameSnapshot: product.name }],
    });
    expect(order.items).toHaveLength(1);
    expect(await stockAndSales()).toEqual(before);
  });

  it("replays the same draft for its creator and rejects a different actor or changed details", async () => {
    const { prisma } = db;
    const input = request();
    const count = await prisma.order.count();
    const created = await createOrder(prisma, manager, input);
    await expect(createOrder(prisma, manager, input)).resolves.toEqual(created);
    await expect(createOrder(prisma, cashier, input)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(createOrder(prisma, manager, {
      ...input, items: [{ productId: product.id, qty: 5 }],
    })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(createOrder(prisma, manager, {
      ...input, pickupAt: new Date(Date.parse(input.pickupAt) + 60_000).toISOString(),
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await prisma.order.count()).toBe(count + 1);
    expect(await prisma.orderOperation.count({ where: { requestId: input.requestId } })).toBe(1);
  });

  it("persists one draft and one operation when two connections submit the same request", async () => {
    const { prisma } = db;
    const input = request();
    const count = await prisma.order.count();
    const before = await stockAndSales();
    const first = connectWorker();
    const second = connectWorker();
    const barrier = await db.pool.connect();
    const pending: DraftAttempt[] = [];
    let locked = false;
    try {
      await barrier.query("BEGIN");
      locked = true;
      const { rows: [row] } = await barrier.query<{ pid: number }>(
        'SELECT pg_backend_pid() AS pid FROM "Product" WHERE id = $1 FOR NO KEY UPDATE', [product.id],
      );
      pending.push(Promise.allSettled([createOrder(first.db.prisma, cashier, input)]));
      const firstPid = await waitForBlock(barrier, first.name, row.pid);
      pending.push(Promise.allSettled([createOrder(second.db.prisma, cashier, input)]));
      await waitForBlock(barrier, second.name, firstPid);
      await barrier.query("ROLLBACK");
      locked = false;
      const [[created], [replayed]] = await Promise.all(pending);
      expect(created).toMatchObject({ status: "fulfilled", value: { status: "PENDING" } });
      expect(replayed).toEqual(created);
      expect(await prisma.order.count()).toBe(count + 1);
      expect(await prisma.orderOperation.count({ where: { requestId: input.requestId } })).toBe(1);
      expect(await stockAndSales()).toEqual(before);
    } finally {
      try {
        if (locked) await barrier.query("ROLLBACK");
      } finally {
        barrier.release();
        await Promise.all(pending);
        await Promise.all([first.db.close(), second.db.close()]);
      }
    }
  });

  it("lets a manager cancel a draft once and keeps the original creation result for replay", async () => {
    const { prisma } = db;
    const before = await stockAndSales();
    const draftInput = request();
    const draft = await createOrder(prisma, cashier, draftInput);
    const cancel = { requestId: randomUUID(), orderId: draft.orderId, revision: draft.revision };
    await expect(cancelOrder(prisma, cashier, cancel)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(cancelOrder(prisma, manager, { ...cancel, revision: draft.revision + 1 }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(await prisma.order.findUniqueOrThrow({ where: { id: draft.orderId } }))
      .toMatchObject({ status: "PENDING", revision: draft.revision });
    const cancelled = await cancelOrder(prisma, manager, cancel);
    expect(cancelled).toMatchObject({
      orderId: draft.orderId, status: "CANCELLED", revision: draft.revision + 1,
    });
    await expect(cancelOrder(prisma, manager, cancel)).resolves.toEqual(cancelled);
    await expect(cancelOrder(prisma, manager, { ...cancel, requestId: randomUUID(), revision: cancelled.revision }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await expect(createOrder(prisma, cashier, draftInput)).resolves.toEqual(draft);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: draft.orderId } }))
      .toMatchObject({ status: "CANCELLED", revision: cancelled.revision });
    expect(await prisma.orderOperation.count({ where: { requestId: cancel.requestId } })).toBe(1);
    expect(await stockAndSales()).toEqual(before);
  });

  it("rejects inactive SKUs without persisting a draft or operation", async () => {
    const { prisma } = db;
    const count = await prisma.order.count();
    const input = request();
    await prisma.product.update({ where: { id: product.id }, data: { active: false } });
    await expect(createOrder(prisma, manager, input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await prisma.order.count()).toBe(count);
    expect(await prisma.orderOperation.count({ where: { requestId: input.requestId } })).toBe(0);
  });

  it("rejects undeclared fields including personal data and rejects a pickup in the past", async () => {
    const { prisma } = db;
    const count = await prisma.order.count();
    const input = request();
    for (const invalid of [
      { ...input, customerName: "Synthetic test customer" },
      { ...input, phone: "0000000000" },
      { ...input, items: [{ ...input.items[0], note: "Synthetic contact details" }] },
      { ...input, pickupAt: "2000-01-01T00:00:00.000Z" },
    ]) {
      await expect(createOrder(prisma, cashier, invalid)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      expect(await prisma.orderOperation.count({ where: { requestId: input.requestId } })).toBe(0);
    }
    expect(await prisma.order.count()).toBe(count);
  });

  it("requires an authenticated actor before creating any draft", async () => {
    const { prisma } = db;
    const count = await prisma.order.count();
    const input = request();
    await expect(createOrder(prisma, null, input)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(await prisma.order.count()).toBe(count);
    expect(await prisma.orderOperation.count({ where: { requestId: input.requestId } })).toBe(0);
  });

  it("tracks insufficient demand without a partial hold and later allocates every SKU", async () => {
    const { prisma } = db;
    const other = await prisma.product.create({
      data: { sku: randomUUID(), name: "Cookie", priceMinor: 900, categoryId, stockQty: 0 },
    });
    await adjustStock(prisma, manager, { productId: product.id, delta: 4, reason: "Open test stock" });
    const input = request();
    const before = await stockAndSales();
    const draft = await createOrder(prisma, cashier, { ...input, items: [...input.items, { productId: other.id, qty: 2 }] });
    await expect(readyOrder(prisma, cashier, transition(draft))).rejects.toMatchObject({ code: "CONFLICT" });
    const confirmed = await confirmOrder(prisma, cashier, transition(draft));
    expect(confirmed.status).toBe("CONFIRMED");
    expect(await activeHolds(draft.orderId)).toEqual([]);
    expect(await stockAndSales()).toEqual(before);
    await expect(readyOrder(prisma, cashier, transition(confirmed))).rejects.toMatchObject({ code: "CONFLICT" });
    await adjustStock(prisma, manager, { productId: other.id, delta: 2, reason: "Restock test item" });
    const allocate = transition(confirmed);
    const allocated = await allocateOrder(prisma, cashier, allocate);
    await expect(allocateOrder(prisma, cashier, allocate)).resolves.toEqual(allocated);
    expect(await activeHolds(draft.orderId)).toMatchObject(expect.arrayContaining([
      expect.objectContaining({ productId: product.id, qty: 4 }),
      expect.objectContaining({ productId: other.id, qty: 2 }),
    ]));
    expect(await activeHolds(draft.orderId)).toHaveLength(2);
    const ready = await readyOrder(prisma, cashier, transition(allocated));
    expect(ready.status).toBe("READY");
    expect(await prisma.sale.count()).toBe(before.sales);
    expect(await prisma.payment.count()).toBe(before.payments);
    expect(await prisma.inventoryMovement.count()).toBe(before.movements + 1);
  });

  it("allocates and fulfills an unexpired quote when the current price would exceed the cart limit", async () => {
    const { prisma } = db;
    const draft = await createOrder(prisma, cashier, request());
    const confirmed = await confirmOrder(prisma, cashier, transition(draft));
    expect(await activeHolds(draft.orderId)).toEqual([]);

    // The new unit price is valid, but four units would exceed the order limit.
    await prisma.product.update({ where: { id: product.id }, data: { priceMinor: 600_000_000 } });
    await expect(previewOrder(prisma, cashier, draft.orderId)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await adjustStock(prisma, manager, { productId: product.id, delta: 4, reason: "Restock test item" });
    const allocated = await allocateOrder(prisma, cashier, transition(confirmed));
    const ready = await readyOrder(prisma, cashier, transition(allocated));
    await openShift(prisma, cashier, { requestId: randomUUID(), openingCashMinor: 1000 });

    const fulfilled = await fulfillOrder(prisma, cashier, { ...transition(ready), cashReceivedMinor: 5000 });
    expect(fulfilled).toMatchObject({
      status: "COMPLETED",
      receipt: {
        totalMinor: 4800,
        items: [{ productId: product.id, unitPriceMinor: 1200, qty: 4 }],
        payment: { amountMinor: 4800, receivedMinor: 5000, changeMinor: 200 },
      },
    });
    expect(await activeHolds(draft.orderId)).toEqual([]);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).toMatchObject({ stockQty: 0 });
  });

  it("honors the quoted price and promotion and attributes cash only to the operator's own open shift", async () => {
    const { prisma } = db;
    await activateTestValuation(prisma, manager, product.id);
    await adjustStock(prisma, manager, { productId: product.id, delta: 4, valueMinor: 101, reason: "Open test stock" });
    const promo = await createPromotion(prisma, manager, {
      name: "Test buy three get one", type: "BUY_X_GET_Y", productId: product.id, buyQty: 3, freeQty: 1,
    });
    const draft = await createOrder(prisma, cashier, request());
    const confirmed = await confirmOrder(prisma, cashier, transition(draft));
    const ready = await readyOrder(prisma, cashier, transition(confirmed));
    await prisma.product.update({ where: { id: product.id }, data: { priceMinor: 1800 } });
    await setPromotionActive(prisma, manager, { id: promo.id, active: false });
    await expect(confirmOrder(prisma, cashier, transition(ready))).rejects.toMatchObject({ code: "CONFLICT" });
    const cash = { ...transition(ready), cashReceivedMinor: 4000 };
    await expect(fulfillOrder(prisma, manager, cash)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(fulfillOrder(prisma, cashier, cash)).rejects.toMatchObject({ code: "CONFLICT" });
    const shift = await openShift(prisma, cashier, { requestId: randomUUID(), openingCashMinor: 1000 });
    await expect(fulfillOrder(prisma, manager, cash)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(fulfillOrder(prisma, cashier, { ...cash, cashReceivedMinor: 3599 }))
      .rejects.toMatchObject({ code: "INSUFFICIENT_CASH" });
    expect(await activeHolds(draft.orderId)).toMatchObject([{ qty: 4 }]);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: draft.orderId } }))
      .toMatchObject({ status: "READY", saleId: null });
    const fulfilled = await fulfillOrder(prisma, cashier, cash);
    expect(fulfilled).toMatchObject({
      status: "COMPLETED",
      receipt: {
        totalMinor: 3600, grossTotalMinor: 4800, discountTotalMinor: 1200,
        payment: { amountMinor: 3600, receivedMinor: 4000, changeMinor: 400 },
        items: [{ unitPriceMinor: 1200, qty: 4 }],
      },
    });
    await expect(fulfillOrder(prisma, cashier, cash)).resolves.toEqual(fulfilled);
    await expect(fulfillOrder(prisma, manager, cash)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(fulfillOrder(prisma, cashier, { ...cash, cashReceivedMinor: 4100 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(fulfillOrder(prisma, cashier, { ...transition(fulfilled), cashReceivedMinor: 4000 }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    const saleId = fulfilled.receipt.saleId;
    const workspace = (actor: AuthUser) => getOrdersWorkspace(prisma, actor, {
      page: 1, orderId: draft.orderId, orderNo: "",
    });
    const otherCashier = await prisma.user.create({
      data: { username: randomUUID(), passwordHash: "unused", role: "CASHIER" },
    });
    expect((await workspace(cashier)).selected).toMatchObject({
      receipt: { id: saleId, voided: false }, reservations: [],
    });
    expect((await workspace(otherCashier)).selected?.receipt).toBeNull();
    expect(await prisma.sale.findUniqueOrThrow({ where: { id: saleId } }))
      .toMatchObject({ shiftId: shift.id, cashierId: cashier.id });
    expect(await prisma.order.findUniqueOrThrow({ where: { id: draft.orderId }, include: { reservations: true } }))
      .toMatchObject({ saleId, status: "COMPLETED", reservations: [{ status: "CONSUMED", qty: 4 }] });
    expect(await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).toMatchObject({ stockQty: 0 });
    expect(await prisma.payment.count({ where: { saleId } })).toBe(1);
    expect(await prisma.inventoryMovement.findMany({ where: { saleId } }))
      .toMatchObject([{ productId: product.id, delta: -4, valueDeltaMinor: BigInt(-101) }]);
    expect(await prisma.saleItem.findFirstOrThrow({ where: { saleId } })).toMatchObject({ cogsMinor: BigInt(101) });
    const refund = { saleId, reason: "All resellable", refundConfirmed: true };
    await expect(voidSale(prisma, manager, refund)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await voidSale(prisma, manager, { ...refund, fullReturnConfirmed: true });
    expect((await workspace(manager)).selected?.receipt).toMatchObject({ id: saleId, voided: true });
    expect(await prisma.order.findUniqueOrThrow({ where: { id: draft.orderId } }))
      .toMatchObject({ saleId, status: "COMPLETED" });
    expect(await prisma.productValuation.findUniqueOrThrow({ where: { productId: product.id } }))
      .toMatchObject({ totalValueMinor: BigInt(101) });
    expect(await activeHolds(draft.orderId)).toEqual([]);
  });

  it("retains original holds when bundle replacement fails and atomically replaces them when stock becomes available", async () => {
    const { prisma } = db;
    const other = await prisma.product.create({
      data: { sku: randomUUID(), name: "Replacement product", priceMinor: 900, categoryId },
    });
    const bundle = await prisma.product.create({
      data: { sku: randomUUID(), name: "Brownie set", priceMinor: 2000, categoryId },
    });
    await adjustStock(prisma, manager, { productId: product.id, delta: 4, reason: "Open test stock" });
    await setBundleComponents(prisma, manager, {
      bundleProductId: bundle.id, components: [{ componentProductId: product.id, qty: 2 }],
    });
    const draft = await createOrder(prisma, cashier, { ...request(), items: [{ productId: bundle.id, qty: 2 }] });
    const confirmed = await confirmOrder(prisma, cashier, transition(draft));
    const ready = await readyOrder(prisma, cashier, transition(confirmed));
    const original = await activeHolds(draft.orderId);
    expect(original).toMatchObject([{ productId: product.id, qty: 4 }]);
    await setBundleComponents(prisma, manager, {
      bundleProductId: bundle.id, components: [{ componentProductId: other.id, qty: 1 }],
    });
    await openShift(prisma, cashier, { requestId: randomUUID(), openingCashMinor: 1000 });
    await expect(fulfillOrder(prisma, cashier, { ...transition(ready), cashReceivedMinor: 4000 }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await expect(confirmOrder(prisma, cashier, transition(ready))).rejects.toMatchObject({
      code: expect.stringMatching(/^(CONFLICT|OUT_OF_STOCK)$/),
    });
    expect(await activeHolds(draft.orderId)).toEqual(original);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: draft.orderId } }))
      .toMatchObject({ saleId: null, revision: ready.revision });
    await adjustStock(prisma, manager, { productId: other.id, delta: 2, reason: "Supply replacement components" });
    const replaced = await confirmOrder(prisma, cashier, transition(ready));
    expect(await activeHolds(draft.orderId)).toMatchObject([{ productId: other.id, qty: 2 }]);
    const history = await prisma.orderOperation.findMany({ where: { orderId: draft.orderId, action: "ORDER_CONFIRMED" },
      orderBy: { createdAt: "asc" } });
    expect(history).toHaveLength(2);
    expect(history[0].acceptedQuote).toMatchObject({ quote: { lines: [{ bundleComponentsSnapshot: [{ productId: product.id, qty: 4 }] }] } });
    expect(history[1].acceptedQuote).toMatchObject({ quote: { lines: [{ bundleComponentsSnapshot: [{ productId: other.id, qty: 2 }] }] } });
    expect(await prisma.stockReservation.findUniqueOrThrow({ where: { id: original[0].id } }))
      .toMatchObject({ status: "RELEASED" });
    const cancel = transition(replaced);
    const cancelled = await cancelOrder(prisma, manager, cancel);
    await expect(cancelOrder(prisma, manager, cancel)).resolves.toEqual(cancelled);
    expect(await activeHolds(draft.orderId)).toEqual([]);
    expect(await prisma.stockReservation.count({ where: { orderId: draft.orderId, status: "RELEASED" } })).toBe(2);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ stockQty: 2 });
  });

  it("requires reconfirmation even if the held SKU was reactivated before pickup", async () => {
    const { prisma } = db;
    await adjustStock(prisma, manager, { productId: product.id, delta: 4, reason: "Stock" });
    const draft = await createOrder(prisma, cashier, request());
    const confirmed = await confirmOrder(prisma, cashier, transition(draft));
    const ready = await readyOrder(prisma, cashier, transition(confirmed));
    const before = await activeHolds(draft.orderId);
    await openShift(prisma, cashier, { requestId: randomUUID(), openingCashMinor: 1000 });
    for (const active of [false, true]) {
      await prisma.product.update({ where: { id: product.id }, data: { active } });
    }
    await expect(fulfillOrder(prisma, cashier, { ...transition(ready), cashReceivedMinor: 4800 }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(await activeHolds(draft.orderId)).toEqual(before);
    await expect(confirmOrder(prisma, cashier, transition(ready))).resolves.toMatchObject({ status: "CONFIRMED" });
  });

  it("holds late pickups until a manager accepts them and retains holds when the quote expires", async () => {
    const { prisma } = db;
    await adjustStock(prisma, manager, { productId: product.id, delta: 4, reason: "Open test stock" });
    const draft = await createOrder(prisma, cashier, request());
    const confirmed = await confirmOrder(prisma, cashier, transition(draft));
    const ready = await readyOrder(prisma, cashier, transition(confirmed));
    const retained = await activeHolds(draft.orderId);
    await openShift(prisma, cashier, { requestId: randomUUID(), openingCashMinor: 1000 });
    await prisma.order.update({ where: { id: draft.orderId }, data: { pickupAt: new Date(Date.now() - 60_000) } });
    await expect(fulfillOrder(prisma, cashier, { ...transition(ready), cashReceivedMinor: 4800 }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await expect(approveLateOrder(prisma, cashier, transition(ready))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await activeHolds(draft.orderId)).toEqual(retained);
    const approved = await approveLateOrder(prisma, manager, transition(ready));
    await prisma.order.update({ where: { id: draft.orderId }, data: { quoteExpiresAt: new Date(Date.now() - 1000) } });
    await expect(fulfillOrder(prisma, cashier, { ...transition(approved), cashReceivedMinor: 4800 }))
      .rejects.toMatchObject({ code: "PRICE_CHANGED" });
    expect(await activeHolds(draft.orderId)).toEqual(retained);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: draft.orderId } }))
      .toMatchObject({ saleId: null, lateApprovedAt: expect.any(Date) });
    const yesterday = new Date(Date.now() - 86400000);
    await prisma.order.update({ where: { id: draft.orderId }, data: { pickupAt: yesterday, lateApprovedAt: yesterday } });
    await expect(confirmOrder(prisma, cashier, transition(approved))).rejects.toMatchObject({ code: "CONFLICT" });
    const reviewed = await approveLateOrder(prisma, manager, transition(approved));
    const renewed = await confirmOrder(prisma, cashier, transition(reviewed));
    expect(await prisma.order.findUniqueOrThrow({ where: { id: renewed.orderId } }))
      .toMatchObject({ quoteExpiresAt: getBangkokDayRange().endUtcExclusive });
    const again = await readyOrder(prisma, cashier, transition(renewed));
    await expect(fulfillOrder(prisma, cashier, { ...transition(again), cashReceivedMinor: 4800 }))
      .resolves.toMatchObject({ status: "COMPLETED" });
  });
});
