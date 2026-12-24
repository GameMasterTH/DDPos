import "dotenv/config";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import { createConversionRule, executeStockConversion } from "@/modules/inventory/conversion";
import { adjustStock } from "@/modules/inventory/service";
import { createProduct, setProductActive } from "@/modules/products/service";
import { setBundleComponents } from "@/modules/promotions/service";
import { voidSale } from "@/modules/sales/queries";
import { checkoutSale } from "@/modules/sales/service";
import { openShift } from "@/modules/shifts/service";
import { createStockReceiptDraft, postStockReceipt } from "@/modules/suppliers/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const testDbUrl = process.env.TEST_DATABASE_URL;
if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") {
  throw new Error("Stock lock integration tests require isolated TEST_DATABASE_URL for ddpos_test.");
}

const databaseUrl = new URL(testDbUrl);
type StockOperation = (prisma: CliDbHandle["prisma"]) => Promise<unknown>;

function openWorker(applicationName: string) {
  const url = new URL(databaseUrl);
  url.searchParams.set("application_name", applicationName);
  return createCliDb(url.href);
}

async function waitForBlock(
  observer: PoolClient,
  applicationName: string,
  blockerPids: number[],
) {
  const deadline = Date.now() + 2_000;
  do {
    await observer.query("SELECT pg_stat_clear_snapshot()");
    const { rows } = await observer.query<{ pid: number }>(
      `SELECT pid
       FROM pg_stat_activity
       WHERE application_name = $1 AND pg_blocking_pids(pid) && $2::int[]`,
      [applicationName, blockerPids],
    );
    if (rows[0]) return rows[0].pid;
    await delay(20);
  } while (Date.now() < deadline);

  throw new Error(`Timed out waiting for observed PostgreSQL lock contention from ${applicationName}.`);
}

async function raceOnProduct(
  db: CliDbHandle,
  productId: string,
  first: StockOperation,
  second: StockOperation,
) {
  const barrier = await db.pool.connect();
  const firstName = `stock-lock-first-${randomUUID()}`;
  const secondName = `stock-lock-second-${randomUUID()}`;
  const firstDb = openWorker(firstName);
  const secondDb = openWorker(secondName);
  const pending: Promise<PromiseSettledResult<unknown>[]>[] = [];
  let barrierInTransaction = false;

  try {
    await barrier.query("BEGIN");
    barrierInTransaction = true;
    const { rows } = await barrier.query<{ pid: number }>(
      'SELECT pg_backend_pid() AS pid FROM "Product" WHERE "id" = $1 FOR UPDATE',
      [productId],
    );
    const barrierPid = rows[0].pid;

    const firstResult = Promise.allSettled([first(firstDb.prisma)]);
    pending.push(firstResult);
    const firstPid = await waitForBlock(barrier, firstName, [barrierPid]);

    const secondResult = Promise.allSettled([second(secondDb.prisma)]);
    pending.push(secondResult);
    await waitForBlock(barrier, secondName, [barrierPid, firstPid]);

    await barrier.query("ROLLBACK");
    barrierInTransaction = false;
    const [[winner], [loser]] = await Promise.all([firstResult, secondResult]);
    return { winner, loser };
  } finally {
    try {
      if (barrierInTransaction) await barrier.query("ROLLBACK");
    } finally {
      barrier.release();
      await Promise.all(pending);
      await Promise.all([firstDb.close(), secondDb.close()]);
    }
  }
}

describe("Stock eligibility under concurrent Product locks", () => {
  let db: CliDbHandle;
  let actor: AuthUser;
  let categoryId: string;
  let fixtureId: string;
  let passwordHash: string;

  beforeAll(async () => {
    db = createCliDb(databaseUrl.href);
    const { rows } = await db.pool.query<{ database: string }>(
      "SELECT current_database() AS database",
    );
    expect(rows[0]?.database).toBe("ddpos_test");
    passwordHash = await hashPassword("stock-lock-test-fixture");
  });

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    fixtureId = randomUUID();
    categoryId = await createCategoryFixture(db.prisma, fixtureId);
    actor = await db.prisma.user.create({
      data: { username: fixtureId, passwordHash, role: "MANAGER" },
      select: { id: true, username: true, role: true },
    });
  });

  function product(name: string, openingStock: number) {
    return createProduct(db.prisma, actor, {
      sku: `${fixtureId}-${name}`,
      name,
      categoryId,
      priceMinor: 1_000,
      openingStock,
    });
  }

  function configureBundle(bundleProductId: string, componentProductId: string): StockOperation {
    return (prisma) => setBundleComponents(prisma, actor, {
      bundleProductId,
      components: [{ componentProductId, qty: 1 }],
    });
  }

  function sell(prisma: CliDbHandle["prisma"], productId: string) {
    return checkoutSale(prisma, actor, {
      requestId: `${fixtureId}-checkout`,
      items: [{ productId, qty: 1, expectedPriceMinor: 1_000 }],
      cashReceivedMinor: 1_000,
    });
  }

  async function expectStock(productId: string, qty: number, isBundle = false) {
    const row = await db.prisma.product.findUniqueOrThrow({ where: { id: productId } });
    expect(row).toMatchObject({ stockQty: qty, isBundle });
    const ledger = await db.prisma.inventoryMovement.aggregate({
      where: { productId },
      _sum: { delta: true },
    });
    expect(ledger._sum.delta ?? 0).toBe(qty);
  }

  async function expectMovementCount(productId: string, count: number) {
    expect(await db.prisma.inventoryMovement.count({ where: { productId } })).toBe(count);
  }

  async function expectAuditCount(action: string, count: number) {
    expect(await db.prisma.auditLog.count({ where: { actorId: actor.id, action } })).toBe(count);
  }

  function expectRaceResult(result: Awaited<ReturnType<typeof raceOnProduct>>) {
    expect(result.winner).toMatchObject({ status: "fulfilled" });
    expect(result.loser).toMatchObject({ status: "rejected", reason: { code: "CONFLICT" } });
  }

  it.each(["direct sale", "historical bundle component"])(
    "blocks reclassification while a %s can still be voided",
    async (saleKind) => {
      const candidate = await product("candidate", 1);
      const component = await product("replacement", 2);
      let soldProductId = candidate.id;
      if (saleKind === "historical bundle component") {
        const historicalBundle = await product("historical-bundle", 0);
        await configureBundle(historicalBundle.id, candidate.id)(db.prisma);
        soldProductId = historicalBundle.id;
      }

      const receipt = await sell(db.prisma, soldProductId);
      if (soldProductId !== candidate.id) {
        await configureBundle(soldProductId, component.id)(db.prisma);
      }
      const saleItem = await db.prisma.saleItem.findFirstOrThrow({ where: { saleId: receipt.saleId } });

      await expect(configureBundle(candidate.id, component.id)(db.prisma))
        .rejects.toMatchObject({ code: "CONFLICT" });
      await expectStock(candidate.id, 0);
      expect(await db.prisma.bundleComponent.count({ where: { bundleProductId: candidate.id } })).toBe(0);

      const shift = await openShift(db.prisma, actor, {
        requestId: `${fixtureId}-refund-shift`,
        openingCashMinor: 5_000,
      });
      const voidInput = { saleId: receipt.saleId, reason: "Customer return", refundConfirmed: true };
      const refunded = await voidSale(db.prisma, actor, voidInput);
      expect(refunded.items).toEqual(receipt.items);
      expect(refunded.payment).toEqual(receipt.payment);
      await expect(voidSale(db.prisma, actor, voidInput)).rejects.toMatchObject({ code: "CONFLICT" });

      const sale = await db.prisma.sale.findUniqueOrThrow({ where: { id: receipt.saleId } });
      expect(sale).toMatchObject({ status: "VOIDED", shiftId: null, voidedInShiftId: shift.id });
      expect(await db.prisma.saleItem.findUnique({ where: { id: saleItem.id } })).toEqual(saleItem);
      await expectStock(candidate.id, 1);
      await expectStock(component.id, 2);
      await expectMovementCount(candidate.id, 3);
      await expectAuditCount("SALE_VOIDED", 1);

      await adjustStock(db.prisma, actor, { productId: candidate.id, delta: -1, reason: "Remove returned unit" });
      await configureBundle(candidate.id, component.id)(db.prisma);
      await expectStock(candidate.id, 0, true);
    },
  );

  it.each([true, false])("serializes receiving with reclassification (reclassification first %s)", async (reclassifyFirst) => {
    const candidate = await product("candidate", 0);
    const sibling = await product("sibling", 0);
    const component = await product("component", 2);
    const draft = await createStockReceiptDraft(db.prisma, actor, {
      requestId: `${fixtureId}-draft`,
      receiptNo: fixtureId,
      items: [{ productId: candidate.id, qty: 2 }, { productId: sibling.id, qty: 3 }],
    });

    const reclassify = configureBundle(candidate.id, component.id);
    const post: StockOperation = (prisma) => postStockReceipt(prisma, actor, draft.id);
    expectRaceResult(await raceOnProduct(db, candidate.id,
      reclassifyFirst ? reclassify : post,
      reclassifyFirst ? post : reclassify,
    ));

    const receipt = await db.prisma.stockReceipt.findUniqueOrThrow({ where: { id: draft.id } });
    expect(receipt.status).toBe(reclassifyFirst ? "DRAFT" : "RECEIVED");
    if (reclassifyFirst) expect(receipt).toMatchObject({ postedAt: null, postedById: null });
    await expectStock(candidate.id, reclassifyFirst ? 0 : 2, reclassifyFirst);
    await expectStock(sibling.id, reclassifyFirst ? 0 : 3);
    await expectMovementCount(candidate.id, reclassifyFirst ? 0 : 1);
    await expectMovementCount(sibling.id, reclassifyFirst ? 0 : 1);
    await expectAuditCount("STOCK_RECEIPT_POSTED", reclassifyFirst ? 0 : 1);
    await expectAuditCount("BUNDLE_UPDATED", reclassifyFirst ? 1 : 0);
  });

  it.each([true, false])("serializes positive adjustment with reclassification (reclassification first %s)", async (reclassifyFirst) => {
    const candidate = await product("candidate", 0);
    const component = await product("component", 2);
    const reclassify = configureBundle(candidate.id, component.id);
    const adjust: StockOperation = (prisma) => adjustStock(prisma, actor, {
      productId: candidate.id,
      delta: 2,
      reason: "Count correction",
    });
    expectRaceResult(await raceOnProduct(db, candidate.id,
      reclassifyFirst ? reclassify : adjust,
      reclassifyFirst ? adjust : reclassify,
    ));

    await expectStock(candidate.id, reclassifyFirst ? 0 : 2, reclassifyFirst);
    await expectMovementCount(candidate.id, reclassifyFirst ? 0 : 1);
    await expectAuditCount("STOCK_ADJUSTED", reclassifyFirst ? 0 : 1);
    await expectAuditCount("BUNDLE_UPDATED", reclassifyFirst ? 1 : 0);
  });

  it.each([true, false])("serializes conversion with reclassification (reclassification first %s)", async (reclassifyFirst) => {
    const source = await product("source", 4);
    const candidate = await product("candidate", 0);
    const component = await product("component", 2);
    const rule = await createConversionRule(db.prisma, actor, {
      sourceProductId: source.id,
      targetProductId: candidate.id,
      outputQtyPerSource: 3,
    });

    const reclassify = configureBundle(candidate.id, component.id);
    const requestId = `${fixtureId}-conversion`;
    const convert: StockOperation = (prisma) => executeStockConversion(prisma, actor, {
      requestId,
      ruleId: rule.id,
      sourceQty: 2,
      reason: "Slice whole items",
    });
    expectRaceResult(await raceOnProduct(db, candidate.id,
      reclassifyFirst ? reclassify : convert,
      reclassifyFirst ? convert : reclassify,
    ));

    await expectStock(candidate.id, reclassifyFirst ? 0 : 6, reclassifyFirst);
    await expectStock(source.id, reclassifyFirst ? 4 : 2);
    await expectMovementCount(candidate.id, reclassifyFirst ? 0 : 1);
    await expectMovementCount(source.id, reclassifyFirst ? 1 : 2);
    expect(await db.prisma.stockConversion.count({ where: { requestId } })).toBe(reclassifyFirst ? 0 : 1);
    await expectAuditCount("STOCK_CONVERTED", reclassifyFirst ? 0 : 1);
    await expectAuditCount("BUNDLE_UPDATED", reclassifyFirst ? 1 : 0);
  });

  it.each([true, false])("serializes bundle checkout with component deactivation (deactivation first %s)", async (deactivateFirst) => {
    const component = await product("component", 2);
    const bundle = await product("bundle", 0);
    await configureBundle(bundle.id, component.id)(db.prisma);
    const deactivate: StockOperation = (prisma) => setProductActive(prisma, actor, { id: component.id, active: false });
    const checkout: StockOperation = (prisma) => sell(prisma, bundle.id);

    const { winner, loser } = await raceOnProduct(db, component.id,
      deactivateFirst ? deactivate : checkout,
      deactivateFirst ? checkout : deactivate,
    );
    expect(winner.status).toBe("fulfilled");
    if (deactivateFirst) {
      expect(loser).toMatchObject({ status: "rejected", reason: { code: "CONFLICT" } });
    } else {
      expect(loser.status).toBe("fulfilled");
    }

    const row = await db.prisma.product.findUniqueOrThrow({ where: { id: component.id } });
    expect(row.active).toBe(false);
    await expectStock(component.id, deactivateFirst ? 2 : 1);
    await expectStock(bundle.id, 0, true);
    await expectMovementCount(component.id, deactivateFirst ? 1 : 2);
    const sale = await db.prisma.sale.findUnique({
      where: { requestId: `${fixtureId}-checkout` },
      include: { payment: true, items: true },
    });
    if (deactivateFirst) {
      expect(sale).toBeNull();
    } else {
      expect(sale).toMatchObject({ status: "COMPLETED", payment: { amountMinor: 1_000 } });
      expect(sale?.items[0].bundleComponentsSnapshot).toMatchObject([{ productId: component.id, qty: 1 }]);
    }
    await expectAuditCount("SALE_COMPLETED", deactivateFirst ? 0 : 1);
    await expectAuditCount("PRODUCT_DEACTIVATED", 1);
  });
});
