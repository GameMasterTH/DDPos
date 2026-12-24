import "dotenv/config";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuthUser } from "@/lib/server/session";
import { createConversionRule, executeStockConversion } from "@/modules/inventory/conversion";
import { adjustStock } from "@/modules/inventory/service";
import { cancelOrder, confirmOrder, createOrder, fulfillOrder, readyOrder } from "@/modules/orders/service";
import { setBundleComponents } from "@/modules/promotions/service";
import { checkoutSale } from "@/modules/sales/service";
import { closeShift, openShift } from "@/modules/shifts/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const testDbUrl = process.env.TEST_DATABASE_URL;
if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") {
  throw new Error("Order lock integration tests require isolated TEST_DATABASE_URL for ddpos_test.");
}
const databaseUrl = testDbUrl;
type StockOperation = (prisma: CliDbHandle["prisma"]) => Promise<unknown>;

function connectWorker() {
  const name = `order-lock-${randomUUID()}`;
  const url = new URL(databaseUrl);
  url.searchParams.set("application_name", name);
  return { name, db: createCliDb(url.href) };
}

async function waitForBlock(observer: PoolClient, application: string, blockers: number[]) {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    await observer.query("SELECT pg_stat_clear_snapshot()");
    const { rows: [waiting] } = await observer.query<{ pid: number }>(
      "SELECT pid FROM pg_stat_activity WHERE application_name = $1 AND pg_blocking_pids(pid) && $2::int[]",
      [application, blockers],
    );
    if (waiting) return waiting.pid;
    await delay(20);
  }
  throw new Error(`Expected database lock contention for ${application}`);
}

async function raceOnProduct(db: CliDbHandle, productId: string, first: StockOperation, second: StockOperation, shift = false) {
  const [leader, follower] = [connectWorker(), connectWorker()];
  const barrier = await db.pool.connect();
  const pending: Promise<PromiseSettledResult<unknown>[]>[] = [];
  let locked = false;
  try {
    await barrier.query("BEGIN");
    locked = true;
    const { rows: [row] } = await barrier.query<{ pid: number }>(
      shift ? 'SELECT pg_backend_pid() AS pid FROM "Shift" WHERE id = $1 FOR UPDATE'
        : 'SELECT pg_backend_pid() AS pid FROM "Product" WHERE id = $1 FOR NO KEY UPDATE', [productId],
    );
    const firstResult = Promise.allSettled([first(leader.db.prisma)]);
    pending.push(firstResult);
    const firstPid = await waitForBlock(barrier, leader.name, [row.pid]);
    const secondResult = Promise.allSettled([second(follower.db.prisma)]);
    pending.push(secondResult);
    await waitForBlock(barrier, follower.name, [row.pid, firstPid]);
    await barrier.query("ROLLBACK");
    locked = false;
    const [[firstOutcome], [secondOutcome]] = await Promise.all([firstResult, secondResult]);
    return { firstOutcome, secondOutcome };
  } finally {
    try {
      if (locked) await barrier.query("ROLLBACK");
    } finally {
      barrier.release();
      await Promise.all(pending);
      await Promise.all([leader.db.close(), follower.db.close()]);
    }
  }
}

function transition(order: { orderId: string; revision: number }) {
  return { requestId: randomUUID(), orderId: order.orderId, revision: order.revision };
}

describe("Reservation and stock writers under concurrent Product locks", () => {
  let db: CliDbHandle;
  let manager: AuthUser;
  let categoryId: string;
  let fixture: string;

  beforeAll(async () => {
    db = createCliDb(databaseUrl);
    const { rows: [row] } = await db.pool.query<{ name: string }>("SELECT current_database() AS name");
    expect(row.name).toBe("ddpos_test");
  });

  afterAll(async () => db?.close());

  beforeEach(async () => {
    fixture = randomUUID();
    categoryId = await createCategoryFixture(db.prisma, fixture);
    manager = await db.prisma.user.create({
      data: { username: `order-lock-${fixture}`, passwordHash: "unused-by-domain-fixture", role: "MANAGER" },
      select: { id: true, username: true, role: true },
    });
  });

  function product(prefix: string, stockQty: number) {
    const id = `${prefix}-${fixture}`;
    // The source ID sorts before the other rows so both stock writers meet at the same barrier.
    return db.prisma.$transaction(async tx => {
      const row = await tx.product.create({
        data: { id, sku: id, name: id, priceMinor: 1000, stockQty, categoryId },
      });
      if (stockQty > 0) {
        await tx.inventoryMovement.create({
          data: { productId: id, delta: stockQty, reason: "OPENING_STOCK", actorId: manager.id },
        });
      }
      return row;
    });
  }

  function draft(items: { productId: string; qty: number }[]) {
    return createOrder(db.prisma, manager, {
      requestId: randomUUID(), pickupAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), items,
    });
  }

  async function expectInventory(productId: string, onHand: number, reserved: number) {
    const { prisma } = db;
    expect(await prisma.product.findUniqueOrThrow({ where: { id: productId } }))
      .toMatchObject({ stockQty: onHand });
    expect((await prisma.inventoryMovement.aggregate({ where: { productId }, _sum: { delta: true } }))._sum.delta ?? 0)
      .toBe(onHand);
    expect((await prisma.stockReservation.aggregate({
      where: { productId, status: "ACTIVE" }, _sum: { qty: true },
    }))._sum.qty ?? 0).toBe(reserved);
    expect(reserved).toBeGreaterThanOrEqual(0);
    expect(reserved).toBeLessThanOrEqual(onHand);
  }

  it.each([
    { writer: "checkout", reserveFirst: true },
    { writer: "checkout", reserveFirst: false },
    { writer: "adjustment", reserveFirst: true },
    { writer: "adjustment", reserveFirst: false },
    { writer: "conversion", reserveFirst: true },
    { writer: "conversion", reserveFirst: false },
  ] as const)("serializes reservation with $writer (reservation first = $reserveFirst)", async ({ writer, reserveFirst }) => {
    const { prisma } = db;
    const source = await product("a-source", 30);
    const bundle = await product("b-bundle", 0);
    const target = await product("c-target", 0);
    await setBundleComponents(prisma, manager, {
      bundleProductId: bundle.id,
      components: [{ componentProductId: source.id, qty: 2 }],
    });
    const order = await draft([{ productId: source.id, qty: 4 }, { productId: bundle.id, qty: 4 }]);
    const reserve: StockOperation = txClient => confirmOrder(txClient, manager, transition(order));

    let consume: StockOperation;
    if (writer === "checkout") {
      const input = {
        requestId: randomUUID(), cashReceivedMinor: 11_000,
        items: [
          { productId: source.id, qty: 3, expectedPriceMinor: 1000 },
          { productId: bundle.id, qty: 8, expectedPriceMinor: 1000 },
        ],
      };
      consume = txClient => checkoutSale(txClient, manager, input);
    } else if (writer === "adjustment") {
      consume = txClient => adjustStock(txClient, manager, {
        productId: source.id, delta: -19, reason: "Remove nineteen units",
      });
    } else {
      const rule = await createConversionRule(prisma, manager, {
        sourceProductId: source.id, targetProductId: target.id, outputQtyPerSource: 2,
      });
      consume = txClient => executeStockConversion(txClient, manager, {
        requestId: randomUUID(), ruleId: rule.id, sourceQty: 19, reason: "Transfer nineteen units",
      });
    }

    const results = await raceOnProduct(
      db, source.id, reserveFirst ? reserve : consume, reserveFirst ? consume : reserve,
    );
    expect(results.firstOutcome).toMatchObject({ status: "fulfilled" });
    if (reserveFirst) {
      expect(results.secondOutcome).toMatchObject({ status: "rejected", reason: { code: "OUT_OF_STOCK" } });
    } else {
      expect(results.secondOutcome).toMatchObject({ status: "fulfilled", value: { status: "CONFIRMED" } });
    }

    await expectInventory(source.id, reserveFirst ? 30 : 11, reserveFirst ? 12 : 0);
    await expectInventory(bundle.id, 0, 0);
    await expectInventory(target.id, !reserveFirst && writer === "conversion" ? 38 : 0, 0);
    expect(await prisma.stockReservation.findMany({ where: { orderId: order.orderId } }))
      .toMatchObject(reserveFirst ? [{ productId: source.id, qty: 12, status: "ACTIVE" }] : []);
    const lines = await prisma.reservationLine.findMany({ where: { reservation: { orderId: order.orderId } }, orderBy: { qty: "asc" } });
    expect(lines.map(l => l.qty)).toEqual(reserveFirst ? [4, 8] : []);
    expect(await prisma.inventoryMovement.count({ where: { productId: source.id } })).toBe(reserveFirst ? 1 : 2);
    const expectedSales = !reserveFirst && writer === "checkout" ? 1 : 0;
    expect(await prisma.sale.count({ where: { cashierId: manager.id } })).toBe(expectedSales);
    expect(await prisma.payment.count({ where: { sale: { cashierId: manager.id } } })).toBe(expectedSales);
    expect(await prisma.stockConversion.count({ where: { actorId: manager.id } }))
      .toBe(!reserveFirst && writer === "conversion" ? 1 : 0);
  });

  it.each([true, false])("locks bundle changes against allocation (change first = %s)", async changeFirst => {
    const { prisma } = db;
    const bundle = await product("a-config", 0);
    const old = await product("b-old", 4);
    const replacement = await product("c-new", 4);
    const assign = (client: CliDbHandle["prisma"], componentProductId: string) =>
      setBundleComponents(client, manager, { bundleProductId: bundle.id, components: [{ componentProductId, qty: 2 }] });
    await assign(prisma, old.id);
    const draftOrder = await draft([{ productId: bundle.id, qty: 2 }]);
    const reserve: StockOperation = client => confirmOrder(client, manager, transition(draftOrder));
    const change: StockOperation = client => assign(client, replacement.id);
    const result = await raceOnProduct(db, bundle.id, changeFirst ? change : reserve, changeFirst ? reserve : change);
    expect(result.firstOutcome.status).toBe("fulfilled");
    expect(result.secondOutcome.status).toBe("fulfilled");
    await expectInventory(old.id, 4, changeFirst ? 0 : 4);
    await expectInventory(replacement.id, 4, changeFirst ? 4 : 0);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: draftOrder.orderId } });
    const mark = readyOrder(prisma, manager, transition({ orderId: order.id, revision: order.revision }));
    if (changeFirst) await expect(mark).resolves.toMatchObject({ status: "READY" });
    else await expect(mark).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it.each([true, false])("serializes shift close with pickup (close first = %s)", async closeFirst => {
    const { prisma } = db;
    const p = await product("a-shift", 1);
    const order = await draft([{ productId: p.id, qty: 1 }]);
    const confirmed = await confirmOrder(prisma, manager, transition(order));
    const ready = await readyOrder(prisma, manager, transition(confirmed));
    const shift = await openShift(prisma, manager, { requestId: randomUUID(), openingCashMinor: 0 });
    const close: StockOperation = client => closeShift(client, manager, {
      shiftId: shift.id, closeRequestId: randomUUID(), countedCashMinor: closeFirst ? 0 : 1000,
    });
    const pay: StockOperation = client => fulfillOrder(client, manager, { ...transition(ready), cashReceivedMinor: 1000 });
    const result = await raceOnProduct(db, shift.id, closeFirst ? close : pay, closeFirst ? pay : close, true);
    expect(result.firstOutcome.status).toBe("fulfilled");
    expect(result.secondOutcome.status).toBe(closeFirst ? "rejected" : "fulfilled");
    expect(await prisma.sale.count({ where: { shiftId: shift.id } })).toBe(closeFirst ? 0 : 1);
    await expectInventory(p.id, closeFirst ? 1 : 0, closeFirst ? 1 : 0);
  });

  it.each([true, false])("serializes duplicate fulfillment (same request = %s)", async same => {
    const { prisma } = db;
    const p = await product("a-duplicate", 1);
    const order = await draft([{ productId: p.id, qty: 1 }]);
    const confirmed = await confirmOrder(prisma, manager, transition(order));
    const ready = await readyOrder(prisma, manager, transition(confirmed));
    await openShift(prisma, manager, { requestId: randomUUID(), openingCashMinor: 0 });
    const pay = { ...transition(ready), cashReceivedMinor: 1000 };
    const result = await raceOnProduct(db, p.id, c => fulfillOrder(c, manager, pay),
      c => fulfillOrder(c, manager, same ? pay : { ...pay, requestId: randomUUID() }));
    expect(result.firstOutcome.status).toBe("fulfilled");
    if (same) expect(result.secondOutcome).toEqual(result.firstOutcome);
    else expect(result.secondOutcome).toMatchObject({ status: "rejected", reason: { code: "CONFLICT" } });
    await expectInventory(p.id, 0, 0);
    expect(await prisma.sale.count({ where: { cashierId: manager.id } })).toBe(1);
    expect(await prisma.payment.count({ where: { sale: { cashierId: manager.id } } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { entityId: order.orderId, action: "ORDER_FULFILLED" } })).toBe(1);
  });

  it.each([true, false])("serializes cancellation and fulfillment (cancel first = %s)", async cancelFirst => {
    const { prisma } = db;
    const source = await product("a-pickup", 4);
    const order = await draft([{ productId: source.id, qty: 4 }]);
    const confirmed = await confirmOrder(prisma, manager, transition(order));
    const ready = await readyOrder(prisma, manager, transition(confirmed));
    const shift = await openShift(prisma, manager, { requestId: randomUUID(), openingCashMinor: 1000 });
    const cancel = transition(ready);
    const pay = { ...transition(ready), cashReceivedMinor: 4000 };
    const release: StockOperation = client => cancelOrder(client, manager, cancel);
    const fulfill: StockOperation = client => fulfillOrder(client, manager, pay);
    const result = await raceOnProduct(db, source.id, cancelFirst ? release : fulfill, cancelFirst ? fulfill : release);
    expect(result.firstOutcome).toMatchObject({
      status: "fulfilled", value: { status: cancelFirst ? "CANCELLED" : "COMPLETED" },
    });
    expect(result.secondOutcome).toMatchObject({ status: "rejected", reason: { code: "CONFLICT" } });
    await expectInventory(source.id, cancelFirst ? 4 : 0, 0);
    const recorded = await prisma.order.findUniqueOrThrow({
      where: { id: order.orderId }, include: { reservations: true, sale: { include: { payment: true } } },
    });
    expect(recorded.reservations).toMatchObject([{ qty: 4, status: cancelFirst ? "RELEASED" : "CONSUMED" }]);
    if (cancelFirst) expect(recorded.saleId).toBeNull();
    else expect(recorded.sale).toMatchObject({ shiftId: shift.id, payment: { amountMinor: 4000 } });
    expect(await prisma.sale.count({ where: { cashierId: manager.id } })).toBe(cancelFirst ? 0 : 1);
    expect(await prisma.payment.count({ where: { sale: { cashierId: manager.id } } })).toBe(cancelFirst ? 0 : 1);
  });
});
