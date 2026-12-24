import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import { createProduct, updateProduct } from "@/modules/products/service";
import { checkoutSale, checkoutSaleInTransaction } from "@/modules/sales/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error("TEST_DATABASE_URL is required for checkout integration tests.");
}

describe("Atomic POS Checkout & Immutable Receipt integration", () => {
  let dbHandle: CliDbHandle;
  let cakeCategoryId: string;
  let browniesCategoryId: string;
  let managerActor: AuthUser;
  let cashierActor: AuthUser;

  beforeAll(() => {
    dbHandle = createCliDb(TEST_DB_URL);
  });

  afterAll(async () => {
    await dbHandle.close();
  });

  beforeEach(async () => {
    const { prisma } = dbHandle;
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "Ingredient",
        "AuditLog",
        "Payment",
        "SaleDiscount",
        "SaleItem",
        "InventoryMovement",
        "Sale",
        "CashMovement",
        "Shift",
        "Session",
        "StockReceiptItem",
        "StockReceipt",
        "Supplier",
        "StockConversion",
        "ConversionRule",
        "BundleComponent",
        "Promotion",
        "Product",
        "Category",
        "StoreSettings",
        "User"
      RESTART IDENTITY CASCADE
    `);

    cakeCategoryId = await createCategoryFixture(prisma, "Cake");
    browniesCategoryId = await createCategoryFixture(prisma, "Brownies");

    await prisma.storeSettings.create({
      data: {
        id: "default",
        storeName: "Marvelle Cake",
        address: "Bangkok, Thailand",
        contact: "02-000-0000",
        currency: "THB",
        timezone: "Asia/Bangkok",
        receiptFooter: "Thank you for shopping at Marvelle Cake",
      },
    });

    const mgr = await prisma.user.create({
      data: {
        username: "manager1",
        passwordHash: await hashPassword("ManagerPass123!"),
        role: "MANAGER",
        active: true,
      },
    });
    managerActor = { id: mgr.id, username: mgr.username, role: mgr.role };

    const csh = await prisma.user.create({
      data: {
        username: "cashier1",
        passwordHash: await hashPassword("CashierPass123!"),
        role: "CASHIER",
        active: true,
      },
    });
    cashierActor = { id: csh.id, username: csh.username, role: csh.role };

    await prisma.shift.create({
      data: {
        cashierId: csh.id,
        cashierNameSnapshot: csh.username,
        status: "OPEN",
        openRequestId: `checkout-open-${csh.id}`,
        openingCashMinor: 100000,
      },
    });
  });

  it("rolls back the entire checkout if the enclosing operation fails after payment", async () => {
    const { prisma } = dbHandle;
    const product = await createProduct(prisma, managerActor, {
      sku: "TX-1", name: "Cake", categoryId: cakeCategoryId, priceMinor: 100, openingStock: 2,
    });
    const input = {
      requestId: "enclosing-operation",
      items: [{ productId: product.id, qty: 1, expectedPriceMinor: 100 }],
      cashReceivedMinor: 150,
    };
    const auditBefore = await prisma.auditLog.count();
    await expect(prisma.$transaction(async (tx) => {
      const receipt = await checkoutSaleInTransaction(tx, cashierActor, input);
      expect(await tx.payment.count({ where: { saleId: receipt.saleId } })).toBe(1);
      expect((await tx.product.findUniqueOrThrow({ where: { id: product.id } })).stockQty).toBe(1);
      throw new Error("outer write failed");
    })).rejects.toThrow("outer write failed");
    expect(await prisma.sale.count()).toBe(0);
    expect(await prisma.payment.count()).toBe(0);
    expect(await prisma.saleItem.count()).toBe(0);
    expect(await prisma.auditLog.count()).toBe(auditBefore);
    expect(await prisma.inventoryMovement.count({ where: { productId: product.id } })).toBe(1);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQty).toBe(2);
    const committed = await prisma.$transaction((tx) => checkoutSaleInTransaction(tx, cashierActor, input));
    expect((await checkoutSale(prisma, cashierActor, input)).saleId).toBe(committed.saleId);
    expect(await prisma.payment.count()).toBe(1);
  });

  it("commits sale, items, payment, stock decrements, movements, and immutable receipt atomically", async () => {
    const { prisma } = dbHandle;

    const p1 = await createProduct(prisma, managerActor, {
      sku: "MC-001",
      name: "Chiffon Cake Pandan",
      categoryId: cakeCategoryId,
      priceMinor: 16500,
      openingStock: 10,
    });

    const p2 = await createProduct(prisma, managerActor, {
      sku: "MC-002",
      name: "Butter Cake Vanilla",
      categoryId: cakeCategoryId,
      priceMinor: 18500,
      openingStock: 5,
    });

    // Include duplicate p1 rows to verify server-side merging before stock check
    const receipt = await checkoutSale(prisma, cashierActor, {
      requestId: "req-checkout-success-001",
      items: [
        { productId: p1.id, qty: 1, expectedPriceMinor: 16500 },
        { productId: p1.id, qty: 2, expectedPriceMinor: 16500 },
        { productId: p2.id, qty: 1, expectedPriceMinor: 18500 },
      ],
      cashReceivedMinor: 70000, // ฿700.00
    });

    // 3 * 16500 + 1 * 18500 = 68000 (฿680.00), change = 2000 (฿20.00)
    expect(receipt.currency).toBe("THB");
    expect(receipt.cashierName).toBe("cashier1");
    expect(receipt.storeSnapshot.storeName).toBe("Marvelle Cake");
    expect(receipt.totalItems).toBe(4);
    expect(receipt.totalMinor).toBe(68000);
    expect(receipt.payment.receivedMinor).toBe(70000);
    expect(receipt.payment.changeMinor).toBe(2000);
    expect(receipt.items).toHaveLength(2);

    const updatedP1 = await prisma.product.findUniqueOrThrow({
      where: { id: p1.id },
    });
    const updatedP2 = await prisma.product.findUniqueOrThrow({
      where: { id: p2.id },
    });
    expect(updatedP1.stockQty).toBe(7);
    expect(updatedP2.stockQty).toBe(4);

    // Inventory movements reconcile exactly with stockQty
    const p1Movements = await prisma.inventoryMovement.findMany({
      where: { productId: p1.id },
    });
    expect(p1Movements.reduce((sum, m) => sum + m.delta, 0)).toBe(7);
  });

  it("rolls back completely when a second item has insufficient stock", async () => {
    const { prisma } = dbHandle;

    const p1 = await createProduct(prisma, managerActor, {
      sku: "MC-010",
      name: "Available Item",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 10,
    });

    const p2 = await createProduct(prisma, managerActor, {
      sku: "MC-011",
      name: "Low Stock Item",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 1,
    });

    await expect(
      checkoutSale(prisma, cashierActor, {
        requestId: "req-insufficient-stock-001",
        items: [
          { productId: p1.id, qty: 3, expectedPriceMinor: 10000 },
          { productId: p2.id, qty: 2, expectedPriceMinor: 10000 },
        ],
        cashReceivedMinor: 50000,
      }),
    ).rejects.toMatchObject({ code: "OUT_OF_STOCK" });

    // Both products untouched, zero sales/payments created
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: p1.id } }))
        .stockQty,
    ).toBe(10);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: p2.id } }))
        .stockQty,
    ).toBe(1);
    expect(await prisma.sale.count()).toBe(0);
    expect(await prisma.payment.count()).toBe(0);
  });

  it("allows only one winner when two independent DB connections race for the last item", async () => {
    const { prisma } = dbHandle;

    const lastItem = await createProduct(prisma, managerActor, {
      sku: "MC-LAST-1",
      name: "Last Cake",
      categoryId: cakeCategoryId,
      priceMinor: 25000,
      openingStock: 1,
    });

    const connA = createCliDb(TEST_DB_URL);
    const connB = createCliDb(TEST_DB_URL);

    try {
      const [resA, resB] = await Promise.allSettled([
        checkoutSale(connA.prisma, cashierActor, {
          requestId: "req-race-A-001",
          items: [
            { productId: lastItem.id, qty: 1, expectedPriceMinor: 25000 },
          ],
          cashReceivedMinor: 25000,
        }),
        checkoutSale(connB.prisma, managerActor, {
          requestId: "req-race-B-001",
          items: [
            { productId: lastItem.id, qty: 1, expectedPriceMinor: 25000 },
          ],
          cashReceivedMinor: 25000,
        }),
      ]);

      const fulfilled = [resA, resB].filter((r) => r.status === "fulfilled");
      const rejected = [resA, resB].filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      if (rejected[0]?.status === "rejected") {
        expect(rejected[0].reason).toMatchObject({ code: "OUT_OF_STOCK" });
      }

      const finalProduct = await prisma.product.findUniqueOrThrow({
        where: { id: lastItem.id },
      });
      expect(finalProduct.stockQty).toBe(0);
      expect(await prisma.sale.count()).toBe(1);
    } finally {
      await Promise.all([connA.close(), connB.close()]);
    }
  });

  it("enforces idempotency on duplicate requestId and rejects altered payload or different cashier", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-IDEM",
      name: "Marble Cake",
      categoryId: cakeCategoryId,
      priceMinor: 17500,
      openingStock: 10,
    });

    const payload = {
      requestId: "req-idem-001",
      items: [{ productId: product.id, qty: 2, expectedPriceMinor: 17500 }],
      cashReceivedMinor: 40000,
    };

    const first = await checkoutSale(prisma, cashierActor, payload);
    const duplicate = await checkoutSale(prisma, cashierActor, payload);

    expect(duplicate.saleId).toBe(first.saleId);
    expect(duplicate.invoiceNo).toBe(first.invoiceNo);
    expect(await prisma.sale.count()).toBe(1);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: product.id } }))
        .stockQty,
    ).toBe(8);

    // Altered payload with same requestId -> CONFLICT
    await expect(
      checkoutSale(prisma, cashierActor, {
        ...payload,
        cashReceivedMinor: 50000,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Different cashier with same requestId -> CONFLICT
    await expect(
      checkoutSale(prisma, managerActor, payload),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("rejects stale client prices (PRICE_CHANGED), insufficient cash, and anonymous requests", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-PRICE",
      name: "Brownies Panggang",
      categoryId: browniesCategoryId,
      priceMinor: 19500,
      openingStock: 6,
    });

    // Manager updates price after cashier opened POS
    await updateProduct(prisma, managerActor, {
      id: product.id,
      sku: "MC-PRICE",
      name: "Brownies Panggang",
      categoryId: browniesCategoryId,
      priceMinor: 21000,
    });

    await expect(
      checkoutSale(prisma, cashierActor, {
        requestId: "req-stale-price-001",
        items: [{ productId: product.id, qty: 1, expectedPriceMinor: 19500 }],
        cashReceivedMinor: 25000,
      }),
    ).rejects.toMatchObject({ code: "PRICE_CHANGED" });

    // Insufficient cash with updated price
    await expect(
      checkoutSale(prisma, cashierActor, {
        requestId: "req-short-cash-001",
        items: [{ productId: product.id, qty: 1, expectedPriceMinor: 21000 }],
        cashReceivedMinor: 20000,
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_CASH" });

    // Anonymous actor rejected
    await expect(
      checkoutSale(prisma, null, {
        requestId: "req-anon-001",
        items: [{ productId: product.id, qty: 1, expectedPriceMinor: 21000 }],
        cashReceivedMinor: 25000,
      }),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });

    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: product.id } }))
        .stockQty,
    ).toBe(6);
    expect(await prisma.sale.count()).toBe(0);
  });
});
