import "dotenv/config";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuthUser } from "@/lib/server/session";
import { getBangkokDateString } from "@/lib/time";
import { activateValuation, type Opening } from "@/modules/costing/activation";
import { createConversionRule, executeStockConversion } from "@/modules/inventory/conversion";
import { adjustStock } from "@/modules/inventory/service";
import { createProduct } from "@/modules/products/service";
import { setBundleComponents } from "@/modules/promotions/service";
import { createStockReceiptDraft, createSupplier, postStockReceipt } from "@/modules/suppliers/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const testDbUrl = process.env.TEST_DATABASE_URL;
if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") {
  throw new Error("Valuation integration tests require isolated TEST_DATABASE_URL for ddpos_test.");
}
const databaseUrl = testDbUrl;

describe("Finished-goods valuation activation and stock movements", () => {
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
    const key = randomUUID();
    manager = await db.prisma.user.create({
      data: { username: `valuation-${key}`, passwordHash: "unused-by-domain-fixture", role: "MANAGER" },
      select: { id: true, username: true, role: true },
    });
    categoryId = await createCategoryFixture(db.prisma, key);
  });

  function productInput(openingStock: number, openingValueMinor?: number) {
    return {
      sku: randomUUID(), name: "Valuation cake", categoryId, priceMinor: 1200, openingStock, openingValueMinor,
    };
  }

  function product(openingStock: number, openingValueMinor?: number) {
    return createProduct(db.prisma, manager, productInput(openingStock, openingValueMinor));
  }

  function activation(items: Opening["items"]): Opening {
    return { requestId: randomUUID(), verified: true, items };
  }

  function line(productId: string, quantity: number, valueMinor: number): Opening["items"][number] {
    return { productId, quantity, valueMinor: String(valueMinor) };
  }

  async function expectReconciled(productId: string, quantity: number, value: number) {
    const { prisma } = db;
    const row = await prisma.product.findUniqueOrThrow({ where: { id: productId }, include: { valuation: true } });
    expect(row).toMatchObject({ stockQty: quantity, valuation: { totalValueMinor: BigInt(value) } });
    const valuated = await prisma.inventoryMovement.aggregate({
      where: { productId, valueDeltaMinor: { not: null } },
      _sum: { delta: true, valueDeltaMinor: true },
    });
    expect(row.valuation!.openingQty + (valuated._sum.delta ?? 0)).toBe(quantity);
    expect(row.valuation!.openingValueMinor + (valuated._sum.valueDeltaMinor ?? BigInt(0))).toBe(BigInt(value));
  }

  it("activates the verified physical catalog exactly once under concurrent requests and replays the winner", async () => {
    const { prisma } = db;
    const physical = await product(3);
    const inactive = await product(0);
    await prisma.product.update({ where: { id: inactive.id }, data: { active: false } });
    const bundle = await product(0);
    await setBundleComponents(prisma, manager, {
      bundleProductId: bundle.id, components: [{ componentProductId: physical.id, qty: 2 }],
    });
    const items = [line(physical.id, 3, 101), line(inactive.id, 0, 0)];
    const first = activation(items);
    const second = activation([...items].reverse());
    const connection = createCliDb(databaseUrl);
    try {
      const results = await Promise.allSettled([
        activateValuation(prisma, manager, first),
        activateValuation(connection.prisma, manager, second),
      ]);
      expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
      expect(results).toContainEqual(expect.objectContaining({ status: "rejected", reason: expect.objectContaining({ code: "CONFLICT" }) }));
      const [record] = await prisma.valuationActivation.findMany();
      expect(await prisma.valuationActivation.count()).toBe(1);
      expect(record).toMatchObject({ actorId: manager.id, basis: "INGREDIENT_ONLY", method: "MOVING_WEIGHTED_AVERAGE" });
      expect(record.businessDate.toISOString().slice(0, 10)).toBe(getBangkokDateString(record.effectiveAt));
      await expect(activateValuation(prisma, manager, { ...first, requestId: record.requestId }))
        .resolves.toBe(record.effectiveAt.toISOString());
      await expect(activateValuation(prisma, manager, {
        ...first, requestId: record.requestId, items: [line(physical.id, 3, 102), items[1]],
      })).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await prisma.auditLog.count({ where: { action: "VALUATION_ACTIVATED" } })).toBe(1);
      expect(await prisma.productValuation.findUnique({ where: { productId: bundle.id } })).toBeNull();
      expect(await prisma.inventoryMovement.findFirstOrThrow({ where: { productId: physical.id } }))
        .toMatchObject({ delta: 3, valueDeltaMinor: null });
      await expectReconciled(physical.id, 3, 101);
      await expectReconciled(inactive.id, 0, 0);
    } finally {
      await connection.close();
    }
  });

  it("rejects incomplete counts, out-of-balance ledgers, and cashier activation without writes", async () => {
    const { prisma } = db;
    const physical = await product(2);
    const empty = await product(0);
    const correct = activation([line(physical.id, 2, 100), line(empty.id, 0, 0)]);
    await expect(activateValuation(prisma, { ...manager, role: "CASHIER" }, correct)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(activateValuation(prisma, manager, { ...correct, items: [correct.items[0]] })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(activateValuation(prisma, manager, { ...correct, items: [correct.items[0], line(empty.id, 0, 1)] }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await prisma.product.update({ where: { id: physical.id }, data: { stockQty: 3 } });
    await expect(activateValuation(prisma, manager, { ...correct, items: [line(physical.id, 3, 100), correct.items[1]] }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(await prisma.valuationActivation.count()).toBe(0);
    expect(await prisma.productValuation.count()).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: "VALUATION_ACTIVATED" } })).toBe(0);
  });

  it("records actual incoming value after cutover and rolls back a partially valued receipt", async () => {
    const { prisma } = db;
    const existing = await product(2);
    await activateValuation(prisma, manager, activation([line(existing.id, 2, 100)]));

    const missingValue = productInput(3);
    await expect(createProduct(prisma, manager, missingValue)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await prisma.product.findUnique({ where: { sku: missingValue.sku } })).toBeNull();

    const created = await product(3, 201);
    await expectReconciled(created.id, 3, 201);
    expect(await prisma.inventoryMovement.findFirstOrThrow({ where: { productId: created.id } }))
      .toMatchObject({ delta: 3, valueDeltaMinor: BigInt(201), reason: "OPENING_STOCK" });
    const supplier = await createSupplier(prisma, manager, { name: `Supplier-${randomUUID()}` });
    const draft = (items: { productId: string; qty: number; unitCostMinor?: number }[]) =>
      createStockReceiptDraft(prisma, manager, {
        requestId: randomUUID(), receiptNo: `V-${randomUUID()}`, supplierId: supplier.id, items,
      });
    const [firstProductId, lastProductId] = [existing.id, created.id].sort();
    const incomplete = await draft([
      { productId: firstProductId, qty: 2, unitCostMinor: 50 },
      { productId: lastProductId, qty: 1 },
    ]);
    await expect(postStockReceipt(prisma, manager, incomplete.id)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await prisma.stockReceipt.findUniqueOrThrow({ where: { id: incomplete.id } })).toMatchObject({ status: "DRAFT", postedAt: null });
    expect(await prisma.auditLog.count({ where: { action: "STOCK_RECEIPT_POSTED" } })).toBe(0);
    await expectReconciled(existing.id, 2, 100);
    await expectReconciled(created.id, 3, 201);

    const complete = await draft([
      { productId: existing.id, qty: 2, unitCostMinor: 29 },
      { productId: created.id, qty: 1, unitCostMinor: 90 },
    ]);
    await expect(postStockReceipt(prisma, manager, complete.id)).resolves.toMatchObject({ status: "RECEIVED" });
    await expectReconciled(existing.id, 4, 158);
    await expectReconciled(created.id, 4, 291);
    await expect(postStockReceipt(prisma, manager, complete.id)).rejects.toMatchObject({ code: "CONFLICT" });
    await expectReconciled(existing.id, 4, 158);
    await expectReconciled(created.id, 4, 291);
  });

  it("transfers original value across conversion and deducts moving average with complete rollback on failure", async () => {
    const { prisma } = db;
    const source = await product(3);
    const target = await product(2);
    await activateValuation(prisma, manager, activation([line(source.id, 3, 101), line(target.id, 2, 49)]));
    const rule = await createConversionRule(prisma, manager, {
      sourceProductId: source.id, targetProductId: target.id, outputQtyPerSource: 4,
    });
    const input = { requestId: randomUUID(), ruleId: rule.id, sourceQty: 1, reason: "Slice cake" };
    const invalidActor = { ...manager, id: randomUUID() };
    await expect(executeStockConversion(prisma, invalidActor, input)).rejects.toMatchObject({ code: "P2003" });
    expect(await prisma.stockConversion.count()).toBe(0);
    await expectReconciled(source.id, 3, 101);
    await expectReconciled(target.id, 2, 49);

    const result = await executeStockConversion(prisma, manager, input);
    await expect(executeStockConversion(prisma, manager, input)).resolves.toEqual(result);
    await expectReconciled(source.id, 2, 67);
    await expectReconciled(target.id, 6, 83);
    const withdrawal = { productId: target.id, delta: -3, reason: "Recorded waste" };
    await expect(adjustStock(prisma, invalidActor, withdrawal)).rejects.toMatchObject({ code: "P2003" });
    await expectReconciled(target.id, 6, 83);
    await expect(adjustStock(prisma, manager, { ...withdrawal, delta: -7 })).rejects.toMatchObject({ code: "OUT_OF_STOCK" });
    await expectReconciled(target.id, 6, 83);
    await adjustStock(prisma, manager, withdrawal);
    await expectReconciled(target.id, 3, 41);
    await adjustStock(prisma, manager, withdrawal);
    await expectReconciled(target.id, 0, 0);
  });

  it("values positive adjustments at the current average or at actual cost when replenishing zero stock", async () => {
    const { prisma } = db;
    const existing = await product(2);
    const empty = await product(0);
    await activateValuation(prisma, manager, activation([line(existing.id, 2, 101), line(empty.id, 0, 0)]));

    const adjustment = { productId: existing.id, delta: 1, reason: "Recount" };
    await adjustStock(prisma, manager, adjustment);
    await expectReconciled(existing.id, 3, 152); // 101 / 2 rounds to 51.
    await adjustStock(prisma, manager, { ...adjustment, delta: 2, valueMinor: 999 });
    await expectReconciled(existing.id, 5, 253); // Round 152 * 2 / 3 once.
    await adjustStock(prisma, manager, { ...adjustment, delta: -5 });
    await expectReconciled(existing.id, 0, 0);

    await expect(adjustStock(prisma, manager, adjustment)).rejects.toMatchObject({ code: "CONFLICT" });
    await expectReconciled(existing.id, 0, 0);
    await adjustStock(prisma, manager, { ...adjustment, delta: 2, valueMinor: 199 });
    await expectReconciled(existing.id, 2, 199);

    const freeStock = { ...adjustment, productId: empty.id, valueMinor: 0 };
    await adjustStock(prisma, manager, freeStock);
    await adjustStock(prisma, manager, { ...freeStock, valueMinor: undefined });
    await expectReconciled(empty.id, 2, 0);
    expect(await prisma.inventoryMovement.findMany({
      where: { productId: empty.id }, select: { delta: true, valueDeltaMinor: true },
    })).toEqual([{ delta: 1, valueDeltaMinor: BigInt(0) }, { delta: 1, valueDeltaMinor: BigInt(0) }]);
  });

  it("keeps pre-activation adjustments unknown and rejects a missing balance after activation", async () => {
    const { prisma } = db;
    const existing = await product(2);
    const adjustment = { productId: existing.id, delta: 1, reason: "Recount" };
    const beforeActivation = await adjustStock(prisma, manager, { ...adjustment, valueMinor: 40 });
    const movement = await prisma.inventoryMovement.findUniqueOrThrow({ where: { id: beforeActivation.movement.id } });
    expect(movement).toMatchObject({ delta: 1, valueDeltaMinor: null });
    await activateValuation(prisma, manager, activation([line(existing.id, 3, 140)]));

    // Simulate a legacy writer creating a SKU after activation without a balance.
    const unknown = await prisma.product.create({
      data: { sku: randomUUID(), name: "Missing valuation", priceMinor: 1200, categoryId },
    });
    await expect(adjustStock(prisma, manager, { ...adjustment, productId: unknown.id, valueMinor: 99 }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(await prisma.product.findUniqueOrThrow({ where: { id: unknown.id } })).toMatchObject({ stockQty: 0 });
    expect(await prisma.inventoryMovement.count({ where: { productId: unknown.id } })).toBe(0);
    await expectReconciled(existing.id, 3, 140);
  });
});
