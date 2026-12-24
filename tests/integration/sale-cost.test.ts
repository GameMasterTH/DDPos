import "dotenv/config";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuthUser } from "@/lib/server/session";
import { activateValuation } from "@/modules/costing/activation";
import { createProduct } from "@/modules/products/service";
import { setBundleComponents } from "@/modules/promotions/service";
import { getVoidReturnValueRequirements, voidSale } from "@/modules/sales/queries";
import { checkoutSale, checkoutSaleInTransaction } from "@/modules/sales/service";
import { createStockReceiptDraft, postStockReceipt } from "@/modules/suppliers/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const testDbUrl = process.env.TEST_DATABASE_URL;
if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") {
  throw new Error("Sale cost integration tests require isolated TEST_DATABASE_URL for ddpos_test.");
}
const databaseUrl = testDbUrl;

describe("Cash checkout and void valuation", () => {
  let db: CliDbHandle;
  let verifiedTestDatabase = false;
  let manager: AuthUser;
  let categoryId: string;

  beforeAll(async () => {
    db = createCliDb(databaseUrl);
    const { rows: [target] } = await db.pool.query<{ name: string }>("SELECT current_database() AS name");
    expect(target.name).toBe("ddpos_test");
    verifiedTestDatabase = true;
  });

  function resetTestData() {
    return db.prisma.$executeRaw`TRUNCATE TABLE
      "Ingredient", "Product", "Category", "User", "AuditLog", "StoreSettings", "Promotion", "Supplier"
      RESTART IDENTITY CASCADE`;
  }

  afterAll(async () => {
    try {
      if (verifiedTestDatabase) await resetTestData();
    } finally {
      await db?.close();
    }
  });

  beforeEach(async () => {
    await resetTestData();
    const fixtureId = randomUUID();
    manager = await db.prisma.user.create({
      data: {
        username: `sale-cost-${fixtureId}`,
        passwordHash: "unused-by-domain-fixture",
        role: "MANAGER",
      },
      select: { id: true, username: true, role: true },
    });
    categoryId = await createCategoryFixture(db.prisma, fixtureId);
  });

  function product(prefix: string, stockQty: number) {
    const id = `${prefix}-${randomUUID()}`;
    return db.prisma.product.create({
      data: { id, sku: id, name: id, priceMinor: 100, stockQty, categoryId },
    });
  }

  async function activate(
    balances: { productId: string; openingQty: number; openingValueMinor: bigint }[],
  ) {
    const id = randomUUID();
    const effectiveAt = new Date(Date.now() - 1000);
    await db.prisma.valuationActivation.create({
      data: {
        id, requestId: id, fingerprint: id, actorId: manager.id,
        effectiveAt, businessDate: effectiveAt, basis: "INGREDIENT_ONLY", method: "MOVING_WEIGHTED_AVERAGE",
        balances: { create: balances.map(balance => ({ ...balance, totalValueMinor: balance.openingValueMinor })) },
      },
    });
  }

  function cart(...lines: [productId: string, qty: number][]) {
    return {
      requestId: randomUUID(),
      items: lines.map(([productId, qty]) => ({ productId, qty, expectedPriceMinor: 100 })),
      cashReceivedMinor: 1000,
    };
  }

  function stock(id: string) {
    return db.prisma.product.findUniqueOrThrow({ where: { id }, include: { valuation: true } });
  }

  it.each([
    { description: "one receipt line", lines: [{ qty: 3, totalCostMinor: 10_000 }] },
    { description: "two receipt lines of the same SKU", lines: [
      { qty: 1, totalCostMinor: 2_400 }, { qty: 2, totalCostMinor: 7_600 },
    ] },
    { description: "mixed exact and legacy receipt lines", lines: [
      { qty: 1, unitCostMinor: 2_400 }, { qty: 2, totalCostMinor: 7_600 },
    ] },
    { description: "legacy receipt lines at different unit costs", lines: [
      { qty: 1, unitCostMinor: 2_400 }, { qty: 2, unitCostMinor: 3_800 },
    ] },
  ])("carries the exact purchase total from $description into COGS", async ({ lines }) => {
    const { prisma } = db;
    const item = await product("purchase", 0);
    await activate([{ productId: item.id, openingQty: 0, openingValueMinor: BigInt(0) }]);
    const draft = await createStockReceiptDraft(prisma, manager, {
      requestId: randomUUID(),
      receiptNo: "RCV-" + randomUUID(),
      items: lines.map(line => ({ productId: item.id, ...line })),
    });
    expect(draft.items).toMatchObject([{ qty: 3, totalCostMinor: 10_000, unitCostMinor: null }]);
    expect(await stock(item.id)).toMatchObject({ stockQty: 0, valuation: { totalValueMinor: BigInt(0) } });
    const posted = await postStockReceipt(prisma, manager, draft.id);
    expect(posted).toMatchObject({ status: "RECEIVED", items: draft.items });
    expect(await stock(item.id)).toMatchObject({ stockQty: 3, valuation: { totalValueMinor: BigInt(10_000) } });
    expect(await prisma.inventoryMovement.findMany({ where: { productId: item.id } }))
      .toMatchObject([{ delta: 3, valueDeltaMinor: BigInt(10_000) }]);

    for (const cost of [3333, 3334, 3333]) {
      const sale = await checkoutSale(prisma, manager, cart([item.id, 1]));
      expect(await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.saleId } }))
        .toMatchObject({ cogsMinor: BigInt(cost) });
    }
    expect(await stock(item.id)).toMatchObject({ stockQty: 0, valuation: { totalValueMinor: BigInt(0) } });
  });

  it("rejects a partially priced duplicate SKU and keeps an explicit zero cost", async () => {
    const { prisma } = db;
    const item = await product("zero-purchase", 0);
    await activate([{ productId: item.id, openingQty: 0, openingValueMinor: BigInt(0) }]);
    const request = { requestId: randomUUID(), receiptNo: "RCV-" + randomUUID() };
    const priced = { productId: item.id, qty: 1, totalCostMinor: 0 };
    await expect(createStockReceiptDraft(prisma, manager, {
      ...request, items: [priced, { productId: item.id, qty: 1 }],
    })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await prisma.stockReceipt.count()).toBe(0);

    const draft = await createStockReceiptDraft(prisma, manager, { ...request, items: [priced] });
    await expect(postStockReceipt(prisma, manager, draft.id)).resolves.toMatchObject({
      status: "RECEIVED", items: [{ qty: 1, totalCostMinor: 0 }],
    });
    expect(await prisma.inventoryMovement.findMany({ where: { productId: item.id } }))
      .toMatchObject([{ delta: 1, valueDeltaMinor: BigInt(0) }]);
  });

  it("allocates one summed physical debit between direct and bundle lines, then restores original cost on void", async () => {
    const { prisma } = db;
    const direct = await product("a-shared", 5);
    const bundle = await product("b-bundle", 0);
    const other = await product("c-other", 2);
    await setBundleComponents(prisma, manager, {
      bundleProductId: bundle.id,
      components: [{ componentProductId: other.id, qty: 1 }, { componentProductId: direct.id, qty: 1 }],
    });
    await activate([
      { productId: direct.id, openingQty: 5, openingValueMinor: BigInt(11) },
      { productId: other.id, openingQty: 2, openingValueMinor: BigInt(3) },
    ]);
    const input = cart([bundle.id, 1], [direct.id, 2]);
    const receipt = await checkoutSale(prisma, manager, input);
    await expect(checkoutSale(prisma, manager, input)).resolves.toEqual(receipt);
    const lines = () => prisma.saleItem.findMany({
      where: { saleId: receipt.saleId }, orderBy: { productId: "asc" },
    });
    const original = await lines();
    expect(original).toMatchObject([
      { productId: direct.id, cogsMinor: BigInt(5), componentCosts: [
        { productId: direct.id, qty: 2, costMinor: "5" },
      ] },
      { productId: bundle.id, cogsMinor: BigInt(4), componentCosts: [
        { productId: direct.id, qty: 1, costMinor: "2" },
        { productId: other.id, qty: 1, costMinor: "2" },
      ] },
    ]);
    const movements = () => prisma.inventoryMovement.findMany({
      where: { saleId: receipt.saleId }, orderBy: [{ delta: "asc" }, { productId: "asc" }],
    });
    expect(await movements()).toMatchObject([
      { productId: direct.id, delta: -3, valueDeltaMinor: BigInt(-7) },
      { productId: other.id, delta: -1, valueDeltaMinor: BigInt(-2) },
    ]);
    expect(await stock(direct.id)).toMatchObject({ stockQty: 2, valuation: { totalValueMinor: BigInt(4) } });
    expect(await stock(other.id)).toMatchObject({ stockQty: 1, valuation: { totalValueMinor: BigInt(1) } });
    expect((await stock(bundle.id)).stockQty).toBe(0);

    // Both the remaining average and the virtual bundle composition now differ from the original sale.
    await checkoutSale(prisma, manager, cart([direct.id, 1]));
    await setBundleComponents(prisma, manager, {
      bundleProductId: bundle.id, components: [{ componentProductId: other.id, qty: 2 }],
    });
    const voidInput = { saleId: receipt.saleId, reason: "Resellable return", refundConfirmed: true };
    await expect(getVoidReturnValueRequirements(prisma, manager, receipt.saleId)).resolves.toEqual([]);
    await expect(voidSale(prisma, manager, {
      ...voidInput, returnValues: [{ productId: direct.id, valueMinor: 99 }],
    })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await stock(direct.id)).toMatchObject({ stockQty: 1, valuation: { totalValueMinor: BigInt(2) } });
    await expect(voidSale(prisma, manager, voidInput)).resolves.toMatchObject({ status: "VOIDED" });
    await expect(voidSale(prisma, manager, voidInput)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await lines()).toEqual(original);
    expect(await stock(direct.id)).toMatchObject({ stockQty: 4, valuation: { totalValueMinor: BigInt(9) } });
    expect(await stock(other.id)).toMatchObject({ stockQty: 2, valuation: { totalValueMinor: BigInt(3) } });
    expect(await movements()).toMatchObject([
      { productId: direct.id, delta: -3, valueDeltaMinor: BigInt(-7) },
      { productId: other.id, delta: -1, valueDeltaMinor: BigInt(-2) },
      { productId: other.id, delta: 1, valueDeltaMinor: BigInt(2) },
      { productId: direct.id, delta: 3, valueDeltaMinor: BigInt(7) },
    ]);
  });

  it("rolls back quantity and value when a later write in the enclosing transaction fails", async () => {
    const { prisma } = db;
    const item = await product("rollback", 3);
    await activate([{ productId: item.id, openingQty: 3, openingValueMinor: BigInt(25) }]);
    const input = cart([item.id, 3]);
    let discardedSaleId: string | undefined;
    await expect(prisma.$transaction(async tx => {
      const sale = await checkoutSaleInTransaction(tx, manager, input);
      discardedSaleId = sale.saleId;
      const line = await tx.saleItem.findFirstOrThrow({ where: { saleId: sale.saleId } });
      expect(line.cogsMinor).toBe(BigInt(25));
      const balance = await tx.productValuation.findUniqueOrThrow({ where: { productId: item.id } });
      expect(balance.totalValueMinor).toBe(BigInt(0));
      expect(await tx.payment.count({ where: { saleId: sale.saleId } })).toBe(1);
      throw new Error("Enclosing operation failed");
    })).rejects.toThrow("Enclosing operation failed");
    expect(await prisma.sale.findUnique({ where: { requestId: input.requestId } })).toBeNull();
    expect(await prisma.inventoryMovement.count({ where: { productId: item.id } })).toBe(0);
    expect(await stock(item.id)).toMatchObject({ stockQty: 3, valuation: { totalValueMinor: BigInt(25) } });
    const sale = await checkoutSale(prisma, manager, input);
    expect(sale.saleId).not.toBe(discardedSaleId);
    expect(await stock(item.id)).toMatchObject({ stockQty: 0, valuation: { totalValueMinor: BigInt(0) } });
  });

  it("replays concurrent attempts for the last valued unit without redrawing stock or value", async () => {
    const { prisma } = db;
    const item = await product("last-unit", 1);
    await activate([{ productId: item.id, openingQty: 1, openingValueMinor: BigInt(29) }]);
    const input = cart([item.id, 1]);
    const otherConnection = createCliDb(databaseUrl);
    try {
      const [first, replay] = await Promise.all([
        checkoutSale(prisma, manager, input),
        checkoutSale(otherConnection.prisma, manager, input),
      ]);
      expect(replay.saleId).toBe(first.saleId);
      expect(await stock(item.id)).toMatchObject({ stockQty: 0, valuation: { totalValueMinor: BigInt(0) } });
      expect(await prisma.inventoryMovement.findMany({ where: { productId: item.id } }))
        .toMatchObject([{ saleId: first.saleId, delta: -1, valueDeltaMinor: BigInt(-29) }]);
      expect(await prisma.payment.count({ where: { saleId: first.saleId } })).toBe(1);
    } finally {
      await otherConnection.close();
    }
  });

  it("posts unknown cost before activation and keeps it unknown on void", async () => {
    const { prisma } = db;
    const item = await product("legacy", 2);
    const sale = await checkoutSale(prisma, manager, cart([item.id, 1]));
    await voidSale(prisma, manager, {
      saleId: sale.saleId, reason: "Resellable return", refundConfirmed: true,
    });
    expect(await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.saleId } }))
      .toMatchObject({ cogsMinor: null, componentCosts: null });
    expect(await prisma.inventoryMovement.findMany({
      where: { saleId: sale.saleId }, orderBy: { delta: "asc" },
    })).toMatchObject([
      { delta: -1, valueDeltaMinor: null },
      { delta: 1, valueDeltaMinor: null },
    ]);
    expect(await stock(item.id)).toMatchObject({ stockQty: 2, valuation: null });
  });

  it("captures the first post-activation sale using a reconciled opening and leaves older COGS unknown", async () => {
    const { prisma } = db;
    const item = await createProduct(prisma, manager, {
      sku: randomUUID(), name: "Reconciled brownie", categoryId, priceMinor: 100, openingStock: 4,
    });
    const historical = await checkoutSale(prisma, manager, cart([item.id, 1]));
    const opening = {
      requestId: randomUUID(), verified: true,
      items: [{ productId: item.id, quantity: 3, valueMinor: "100" }],
    };
    await expect(activateValuation(prisma, manager, {
      ...opening, items: [{ ...opening.items[0], quantity: 4 }],
    })).rejects.toMatchObject({ code: "CONFLICT" });
    const effectiveAt = await activateValuation(prisma, manager, opening);
    await expect(activateValuation(prisma, manager, opening)).resolves.toBe(effectiveAt);
    const sale = await checkoutSale(prisma, manager, cart([item.id, 2]));
    const costLine = (saleId: string) => prisma.saleItem.findFirstOrThrow({ where: { saleId } });
    expect(await costLine(historical.saleId)).toMatchObject({ cogsMinor: null });
    expect(await costLine(sale.saleId)).toMatchObject({ cogsMinor: BigInt(67) });
    expect(await stock(item.id)).toMatchObject({
      stockQty: 1,
      valuation: { openingQty: 3, openingValueMinor: BigInt(100), totalValueMinor: BigInt(33) },
    });
  });

  it("restores preactivation stock at the current average and keeps the original COGS unknown", async () => {
    const { prisma } = db;
    const item = await createProduct(prisma, manager, {
      sku: randomUUID(), name: "Legacy brownies", categoryId, priceMinor: 100, openingStock: 5,
    });
    const sale = await checkoutSale(prisma, manager, cart([item.id, 3]));
    await activateValuation(prisma, manager, {
      requestId: randomUUID(), verified: true,
      items: [{ productId: item.id, quantity: 2, valueMinor: "5" }],
    });

    await expect(getVoidReturnValueRequirements(prisma, manager, sale.saleId)).resolves.toEqual([]);
    await voidSale(prisma, manager, { saleId: sale.saleId, reason: "Complete return", refundConfirmed: true });
    expect(await stock(item.id)).toMatchObject({ stockQty: 5, valuation: { totalValueMinor: BigInt(13) } });
    expect(await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.saleId } }))
      .toMatchObject({ cogsMinor: null, componentCosts: null });
    expect(await prisma.inventoryMovement.findMany({
      where: { saleId: sale.saleId }, orderBy: { delta: "asc" },
    })).toMatchObject([
      { delta: -3, valueDeltaMinor: null }, { delta: 3, valueDeltaMinor: BigInt(8) },
    ]);
    expect(await prisma.auditLog.findFirstOrThrow({
      where: { entityId: sale.saleId, action: "SALE_VOIDED" },
    })).toMatchObject({ metadata: {
      returnValuationFallback: [{ productId: item.id, valueMinor: "8", basis: "MOVING_WEIGHTED_AVERAGE" }],
    } });
  });

  it("requires verified actual costs per out-of-stock physical SKU and rejects partial or unrelated input", async () => {
    const { prisma } = db;
    const first = await product("a-manual", 1);
    const second = await product("b-manual", 2);
    const bundle = await product("c-legacy-bundle", 0);
    await setBundleComponents(prisma, manager, {
      bundleProductId: bundle.id,
      components: [{ componentProductId: first.id, qty: 1 }, { componentProductId: second.id, qty: 2 }],
    });
    const sale = await checkoutSale(prisma, manager, cart([bundle.id, 1]));
    await activate([
      { productId: first.id, openingQty: 0, openingValueMinor: BigInt(0) },
      { productId: second.id, openingQty: 0, openingValueMinor: BigInt(0) },
    ]);

    const cashier = { ...manager, role: "CASHIER" } as const;
    await expect(getVoidReturnValueRequirements(prisma, cashier, sale.saleId)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(getVoidReturnValueRequirements(prisma, manager, sale.saleId)).resolves.toEqual([
      { productId: first.id, sku: first.sku, name: first.name, quantity: 1 },
      { productId: second.id, sku: second.sku, name: second.name, quantity: 2 },
    ]);
    const input = { saleId: sale.saleId, reason: "Complete return", refundConfirmed: true };
    const returnValues = [{ productId: first.id, valueMinor: 20 }, { productId: second.id, valueMinor: 0 }];
    for (const invalid of [
      undefined,
      returnValues.slice(0, 1),
      [...returnValues, returnValues[0]],
      [...returnValues, { productId: bundle.id, valueMinor: 90 }],
    ]) {
      await expect(voidSale(prisma, manager, { ...input, returnValues: invalid }))
        .rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    }
    expect(await prisma.sale.findUniqueOrThrow({ where: { id: sale.saleId } })).toMatchObject({ status: "COMPLETED" });
    expect(await prisma.inventoryMovement.count({ where: { saleId: sale.saleId } })).toBe(2);
    expect(await stock(first.id)).toMatchObject({ stockQty: 0, valuation: { totalValueMinor: BigInt(0) } });
    expect(await stock(second.id)).toMatchObject({ stockQty: 0, valuation: { totalValueMinor: BigInt(0) } });
    await expect(voidSale(prisma, cashier, { ...input, returnValues })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(voidSale(prisma, manager, { ...input, returnValues })).resolves.toMatchObject({ status: "VOIDED" });
    expect(await stock(first.id)).toMatchObject({ stockQty: 1, valuation: { totalValueMinor: BigInt(20) } });
    expect(await stock(second.id)).toMatchObject({ stockQty: 2, valuation: { totalValueMinor: BigInt(0) } });
    expect(await prisma.auditLog.findFirstOrThrow({
      where: { entityId: sale.saleId, action: "SALE_VOIDED" },
    })).toMatchObject({ metadata: {
      returnValuationFallback: expect.arrayContaining([
        { productId: first.id, valueMinor: "20", basis: "VERIFIED_ACTUAL" },
        { productId: second.id, valueMinor: "0", basis: "VERIFIED_ACTUAL" },
      ]),
    } });
    expect(await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.saleId } }))
      .toMatchObject({ cogsMinor: null, componentCosts: null });
  });

  it("retains component-level evidence when a synthetic partial-coverage bundle has unknown total cost", async () => {
    const { prisma } = db;
    const known = await product("a-known", 2);
    const unknown = await product("b-unknown", 2);
    const bundle = await product("c-mixed", 0);
    await setBundleComponents(prisma, manager, {
      bundleProductId: bundle.id,
      components: [{ componentProductId: known.id, qty: 1 }, { componentProductId: unknown.id, qty: 1 }],
    });
    await activate([{ productId: known.id, openingQty: 2, openingValueMinor: BigInt(9) }]);
    const sale = await checkoutSale(prisma, manager, cart([bundle.id, 1]));
    expect(await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.saleId } })).toMatchObject({
      cogsMinor: null,
      componentCosts: [
        { productId: known.id, qty: 1, costMinor: "5" },
        { productId: unknown.id, qty: 1, costMinor: null },
      ],
    });
    await voidSale(prisma, manager, {
      saleId: sale.saleId, reason: "Complete resellable return", refundConfirmed: true,
    });
    expect(await stock(known.id)).toMatchObject({ stockQty: 2, valuation: { totalValueMinor: BigInt(9) } });
    expect(await stock(unknown.id)).toMatchObject({ stockQty: 2, valuation: null });
  });
});
