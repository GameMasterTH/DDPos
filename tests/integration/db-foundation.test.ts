import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;

if (!TEST_DB_URL) {
  throw new Error(
    "TEST_DATABASE_URL is required to run integration tests (must point to isolated ddpos_test database).",
  );
}

describe("PostgreSQL schema, constraints, and persistence", () => {
  let dbHandle: CliDbHandle;
  let cakeCategoryId: string;

  beforeAll(() => {
    dbHandle = createCliDb(TEST_DB_URL);
  });

  afterAll(async () => {
    await dbHandle.close();
  });

  beforeEach(async () => {
    await dbHandle.prisma.$executeRawUnsafe(`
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

    cakeCategoryId = await createCategoryFixture(dbHandle.prisma, "Cake");
  });

  it("enforces Product CHECK constraints, unique SKU, and category FK", async () => {
    const { prisma } = dbHandle;

    await expect(
      prisma.product.create({
        data: {
          sku: "NEG-PRICE",
          name: "Bad Price",
          categoryId: cakeCategoryId,
          priceMinor: -100,
          stockQty: 5,
        },
      }),
    ).rejects.toThrow(/Product_priceMinor_non_negative/);

    await expect(
      prisma.product.create({
        data: {
          sku: "NEG-STOCK",
          name: "Bad Stock",
          categoryId: cakeCategoryId,
          priceMinor: 10000,
          stockQty: -1,
        },
      }),
    ).rejects.toThrow(/Product_stockQty_non_negative/);

    await prisma.product.create({
      data: {
        sku: "SKU-001",
        name: "Pandan Chiffon",
        categoryId: cakeCategoryId,
        priceMinor: 16500,
        stockQty: 10,
      },
    });

    await expect(
      prisma.product.create({
        data: {
          sku: "SKU-001",
          name: "Duplicate SKU",
          categoryId: cakeCategoryId,
          priceMinor: 16500,
          stockQty: 2,
        },
      }),
    ).rejects.toThrow(/Unique constraint|Product_sku_key/i);

    await expect(
      prisma.product.create({
        data: {
          sku: "MISSING-CATEGORY",
          name: "Invalid Product",
          categoryId: "missing",
          priceMinor: 16500,
          stockQty: 2,
        },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
  });

  it("enforces InventoryMovement nonzero delta and Sale/SaleItem/Payment invariants", async () => {
    const { prisma } = dbHandle;

    const cashier = await prisma.user.create({
      data: {
        username: "cashier1",
        passwordHash: "scrypt$16384$8$1$00$00",
        role: "CASHIER",
      },
    });

    const product = await prisma.product.create({
      data: {
        sku: "SKU-002",
        name: "Vanilla Butter Cake",
        categoryId: cakeCategoryId,
        priceMinor: 18500,
        stockQty: 5,
      },
    });

    await expect(
      prisma.inventoryMovement.create({
        data: {
          productId: product.id,
          delta: 0,
          reason: "INVALID_ZERO",
          actorId: cashier.id,
        },
      }),
    ).rejects.toThrow(/InventoryMovement_delta_nonzero/);

    // Invalid VOIDED sale without voidReason/voidedAt/voidedById
    await expect(
      prisma.sale.create({
        data: {
          invoiceNo: "INV-BAD-VOID",
          requestId: "req-bad-void",
          requestFingerprint: "fp-1",
          cashierId: cashier.id,
          cashierNameSnapshot: cashier.username,
          storeSnapshot: { storeName: "Marvelle Cake" },
          status: "VOIDED",
          currency: "THB",
          totalMinor: 18500,
        },
      }),
    ).rejects.toThrow(/Sale_void_consistency/);

    const sale = await prisma.sale.create({
      data: {
        invoiceNo: "INV-2026-0001",
        requestId: "req-001",
        requestFingerprint: "fp-001",
        cashierId: cashier.id,
        cashierNameSnapshot: cashier.username,
        storeSnapshot: {
          storeName: "Marvelle Cake",
          address: "Bangkok",
          contact: "02-000-0000",
          receiptFooter: "Thank you",
        },
        status: "COMPLETED",
        currency: "THB",
        totalMinor: 37000,
      },
    });

    // SaleItem mismatch lineTotalMinor vs unitPriceMinor * qty
    await expect(
      prisma.saleItem.create({
        data: {
          saleId: sale.id,
          productId: product.id,
          skuSnapshot: product.sku,
          nameSnapshot: product.name,
          unitPriceMinor: 18500,
          qty: 2,
          lineTotalMinor: 99999,
        },
      }),
    ).rejects.toThrow(/SaleItem_lineTotal_matches/);

    await prisma.saleItem.create({
      data: {
        saleId: sale.id,
        productId: product.id,
        skuSnapshot: product.sku,
        nameSnapshot: product.name,
        unitPriceMinor: 18500,
        qty: 2,
        lineTotalMinor: 37000,
      },
    });

    // Payment receivedMinor < amountMinor (rejected by CHECK constraints)
    await expect(
      prisma.payment.create({
        data: {
          saleId: sale.id,
          method: "CASH",
          amountMinor: 37000,
          receivedMinor: 30000,
          changeMinor: 0,
        },
      }),
    ).rejects.toThrow(/Payment_(received_covers_amount|change_matches)/);

    // Payment mismatched changeMinor
    await expect(
      prisma.payment.create({
        data: {
          saleId: sale.id,
          method: "CASH",
          amountMinor: 37000,
          receivedMinor: 40000,
          changeMinor: 1000,
        },
      }),
    ).rejects.toThrow(/Payment_change_matches/);

    await prisma.payment.create({
      data: {
        saleId: sale.id,
        method: "CASH",
        amountMinor: 37000,
        receivedMinor: 40000,
        changeMinor: 3000,
      },
    });

    // FK RESTRICT prevents hard-deleting product referenced by SaleItem
    await expect(
      prisma.product.delete({ where: { id: product.id } }),
    ).rejects.toThrow(/Foreign key constraint|SaleItem_productId_fkey/i);
  });

  it("enforces StoreSettings singleton and persists data across fresh DB connections", async () => {
    const { prisma } = dbHandle;

    await expect(
      prisma.storeSettings.create({
        data: {
          id: "second-store",
          storeName: "Unauthorized Second Store",
        },
      }),
    ).rejects.toThrow(/StoreSettings_singleton_id/);

    await prisma.storeSettings.create({
      data: {
        id: "default",
        storeName: "Marvelle Cake",
        currency: "THB",
        timezone: "Asia/Bangkok",
      },
    });

    // Open a brand new client/pool to verify persistence across reconnect
    const freshHandle = createCliDb(TEST_DB_URL);
    try {
      const loaded = await freshHandle.prisma.storeSettings.findUnique({
        where: { id: "default" },
      });
      expect(loaded?.storeName).toBe("Marvelle Cake");
      expect(loaded?.currency).toBe("THB");
      expect(loaded?.timezone).toBe("Asia/Bangkok");
    } finally {
      await freshHandle.close();
    }
  });
});
