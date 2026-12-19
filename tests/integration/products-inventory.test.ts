import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import {
  adjustStock,
  listInventoryMovements,
} from "@/modules/inventory/service";
import {
  createProduct,
  listActiveProductsForPos,
  listProducts,
  lookupActiveProductBySku,
  setProductActive,
  updateProduct,
} from "@/modules/products/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error("TEST_DATABASE_URL is required for products/inventory tests.");
}

describe("Products CRUD & Inventory Movements integration", () => {
  let dbHandle: CliDbHandle;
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
        "StoreSettings",
        "User"
      RESTART IDENTITY CASCADE
    `);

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
  });

  it("creates products with opening stock movement, enforces unique SKU, and reflects immediately in POS", async () => {
    const { prisma } = dbHandle;

    const created = await createProduct(prisma, managerActor, {
      sku: "MC-001",
      name: "Chiffon Cake Pandan",
      category: "Cake",
      priceMinor: 16500,
      openingStock: 10,
    });

    expect(created.stockQty).toBe(10);

    // Opening stock created an InventoryMovement reconciling stockQty
    const movements = await listInventoryMovements(prisma, managerActor, {
      productId: created.id,
    });
    expect(movements).toHaveLength(1);
    expect(movements[0]?.delta).toBe(10);
    expect(movements[0]?.reason).toBe("OPENING_STOCK");

    // Duplicate SKU rejected
    await expect(
      createProduct(prisma, managerActor, {
        sku: "MC-001",
        name: "Duplicate",
        category: "Cake",
        priceMinor: 10000,
        openingStock: 0,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // POS (read by cashier) immediately sees the same product from DB
    const posProducts = await listActiveProductsForPos(prisma, cashierActor);
    expect(posProducts).toHaveLength(1);
    expect(posProducts[0]?.id).toBe(created.id);
    expect(posProducts[0]?.priceMinor).toBe(16500);

    // Search & pagination work on shared Products list
    const listed = await listProducts(prisma, managerActor, {
      search: "Pandan",
      activeFilter: "active",
      page: 1,
      pageSize: 10,
    });
    expect(listed.items).toHaveLength(1);
    expect(listed.stats.totalStock).toBe(10);
  });

  it("updates metadata without modifying stock, records audited stock adjustments, and blocks negative stock", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-002",
      name: "Butter Cake Vanilla",
      category: "Cake",
      priceMinor: 18500,
      openingStock: 5,
    });

    const updated = await updateProduct(prisma, managerActor, {
      id: product.id,
      sku: "MC-002",
      name: "Butter Cake Vanilla Premium",
      category: "Cake",
      priceMinor: 19500,
    });
    expect(updated.priceMinor).toBe(19500);
    expect(updated.stockQty).toBe(5);

    // Restock +7 -> 12
    const restocked = await adjustStock(prisma, managerActor, {
      productId: product.id,
      delta: 7,
      reason: "Morning bakery delivery",
    });
    expect(restocked.stockQty).toBe(12);

    // Deduct -4 -> 8
    const deducted = await adjustStock(prisma, managerActor, {
      productId: product.id,
      delta: -4,
      reason: "Damaged during display",
    });
    expect(deducted.stockQty).toBe(8);

    // Deduct -20 (exceeds 8) -> rejected with OUT_OF_STOCK, stock stays 8
    await expect(
      adjustStock(prisma, managerActor, {
        productId: product.id,
        delta: -20,
        reason: "Invalid over-deduction",
      }),
    ).rejects.toMatchObject({ code: "OUT_OF_STOCK" });

    // Sum of InventoryMovement deltas reconciles exactly with Product.stockQty
    const movements = await listInventoryMovements(prisma, managerActor, {
      productId: product.id,
    });
    const sumDelta = movements.reduce((acc, m) => acc + m.delta, 0);
    expect(sumDelta).toBe(8);

    const freshProduct = await prisma.product.findUniqueOrThrow({
      where: { id: product.id },
    });
    expect(freshProduct.stockQty).toBe(8);
  });

  it("deactivates products instead of deleting and rejects cashier/anonymous mutations", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-003",
      name: "Brownies Panggang",
      category: "Brownies",
      priceMinor: 19500,
      openingStock: 4,
    });

    // Cashier cannot create, edit, deactivate, or adjust stock
    await expect(
      createProduct(prisma, cashierActor, {
        sku: "MC-999",
        name: "Unauthorized",
        category: "Cake",
        priceMinor: 1000,
        openingStock: 1,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      updateProduct(prisma, cashierActor, {
        id: product.id,
        sku: "MC-003",
        name: "Hacked Price",
        category: "Brownies",
        priceMinor: 100,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      setProductActive(prisma, cashierActor, {
        id: product.id,
        active: false,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      adjustStock(prisma, cashierActor, {
        productId: product.id,
        delta: 100,
        reason: "Free stock",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Manager deactivates -> hidden from POS, still persisted in DB
    await setProductActive(prisma, managerActor, {
      id: product.id,
      active: false,
    });

    const posProducts = await listActiveProductsForPos(prisma, cashierActor);
    expect(posProducts).toHaveLength(0);

    const allProducts = await listProducts(prisma, managerActor, {
      activeFilter: "inactive",
    });
    expect(allProducts.items).toHaveLength(1);
    expect(allProducts.items[0]?.active).toBe(false);
  });

  it("looks up active in-stock products by exact SKU case-insensitively and rejects invalid states", async () => {
    const { prisma } = dbHandle;

    const activeProduct = await createProduct(prisma, managerActor, {
      sku: "MC-101",
      name: "Matcha Swiss Roll",
      category: "Cake",
      priceMinor: 14500,
      openingStock: 6,
    });

    const inactiveProduct = await createProduct(prisma, managerActor, {
      sku: "MC-102",
      name: "Seasonal Tart",
      category: "Tart",
      priceMinor: 12000,
      openingStock: 3,
    });
    await setProductActive(prisma, managerActor, {
      id: inactiveProduct.id,
      active: false,
    });

    await createProduct(prisma, managerActor, {
      sku: "MC-103",
      name: "Sold Out Cookie",
      category: "Cookie",
      priceMinor: 5500,
      openingStock: 0,
    });

    // Case-insensitive exact SKU match works for cashier
    const found = await lookupActiveProductBySku(prisma, cashierActor, {
      sku: "mc-101",
    });
    expect(found.id).toBe(activeProduct.id);
    expect(found.sku).toBe("MC-101");

    // Inactive product rejected with CONFLICT
    await expect(
      lookupActiveProductBySku(prisma, cashierActor, { sku: "MC-102" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Zero-stock product rejected with OUT_OF_STOCK
    await expect(
      lookupActiveProductBySku(prisma, cashierActor, { sku: "MC-103" }),
    ).rejects.toMatchObject({ code: "OUT_OF_STOCK" });

    // Unknown SKU rejected with NOT_FOUND
    await expect(
      lookupActiveProductBySku(prisma, cashierActor, { sku: "MC-999" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Null actor rejected with UNAUTHENTICATED
    await expect(
      lookupActiveProductBySku(prisma, null, { sku: "MC-101" }),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });
});
