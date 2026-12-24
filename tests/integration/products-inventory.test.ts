import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import {
  listCategories,
  saveCategory,
  setCategoryActive,
} from "@/modules/categories/service";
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
import { createCategoryFixture } from "./fixtures";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error("TEST_DATABASE_URL is required for products/inventory tests.");
}

describe("Products CRUD & Inventory Movements integration", () => {
  let dbHandle: CliDbHandle;
  let cakeCategoryId: string;
  let browniesCategoryId: string;
  let tartCategoryId: string;
  let cookieCategoryId: string;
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
    tartCategoryId = await createCategoryFixture(prisma, "Tart");
    cookieCategoryId = await createCategoryFixture(prisma, "Cookie");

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
      categoryId: cakeCategoryId,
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
        categoryId: cakeCategoryId,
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
      categoryId: cakeCategoryId,
      priceMinor: 18500,
      openingStock: 5,
    });

    const updated = await updateProduct(prisma, managerActor, {
      id: product.id,
      sku: "MC-002",
      name: "Butter Cake Vanilla Premium",
      categoryId: cakeCategoryId,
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
      categoryId: browniesCategoryId,
      priceMinor: 19500,
      openingStock: 4,
    });

    // Cashier cannot create, edit, deactivate, or adjust stock
    await expect(
      createProduct(prisma, cashierActor, {
        sku: "MC-999",
        name: "Unauthorized",
        categoryId: cakeCategoryId,
        priceMinor: 1000,
        openingStock: 1,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      updateProduct(prisma, cashierActor, {
        id: product.id,
        sku: "MC-003",
        name: "Hacked Price",
        categoryId: browniesCategoryId,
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
      categoryId: cakeCategoryId,
      priceMinor: 14500,
      openingStock: 6,
    });

    const inactiveProduct = await createProduct(prisma, managerActor, {
      sku: "MC-102",
      name: "Seasonal Tart",
      categoryId: tartCategoryId,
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
      categoryId: cookieCategoryId,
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

  describe("Category management", () => {
    const categoryDefaults = {
      parentId: null,
      description: null,
      color: null,
      active: true,
    };

    it("creates a category hierarchy and updates its metadata", async () => {
      const { prisma } = dbHandle;
      const parent = await saveCategory(prisma, managerActor, {
        ...categoryDefaults,
        name: "Bakery",
      });
      const child = await saveCategory(prisma, managerActor, {
        ...categoryDefaults,
        name: "Pastries",
        parentId: parent.id,
        description: "Baked daily",
        color: "red",
      });
      const created = await listCategories(prisma, managerActor);
      expect(created.find(({ id }) => id === child.id)).toMatchObject({
        name: "Pastries",
        parentId: parent.id,
        description: "Baked daily",
        color: "red",
        active: true,
      });

      await saveCategory(prisma, managerActor, {
        ...categoryDefaults,
        id: child.id,
        name: "Breakfast Pastries",
      });
      const updated = await listCategories(prisma, managerActor);
      expect(updated.find(({ id }) => id === child.id)).toMatchObject({
        ...categoryDefaults,
        name: "Breakfast Pastries",
      });
    });

    it("rejects duplicate names and a move under a descendant", async () => {
      const { prisma } = dbHandle;
      const parent = await saveCategory(prisma, managerActor, {
        ...categoryDefaults,
        name: "Seasonal",
      });
      const child = await saveCategory(prisma, managerActor, {
        ...categoryDefaults,
        name: "Holiday",
        parentId: parent.id,
      });
      const grandchild = await saveCategory(prisma, managerActor, {
        ...categoryDefaults,
        name: "Year End",
        parentId: child.id,
      });

      await expect(
        saveCategory(prisma, managerActor, {
          ...categoryDefaults,
          name: "seasonal",
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(
        saveCategory(prisma, managerActor, {
          ...categoryDefaults,
          id: parent.id,
          name: parent.name,
          parentId: grandchild.id,
        }),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

      const categories = await listCategories(prisma, managerActor);
      expect(
        categories.filter(({ name }) => name.toLowerCase() === "seasonal"),
      ).toHaveLength(1);
      expect(categories.find(({ id }) => id === parent.id)?.parentId).toBeNull();
      expect(categories.find(({ id }) => id === child.id)?.parentId).toBe(
        parent.id,
      );
    });

    it("serializes conflicting parent changes and rejects invalid category data", async () => {
      const { prisma } = dbHandle;
      for (const name of ["   ", "x".repeat(81)]) {
        await expect(saveCategory(prisma, managerActor, {
          ...categoryDefaults, name,
        })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      }
      await expect(saveCategory(prisma, managerActor, {
        ...categoryDefaults, id: cakeCategoryId, name: "Cake", parentId: cakeCategoryId,
      })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

      const changes = await Promise.allSettled([
        saveCategory(prisma, managerActor, {
          ...categoryDefaults, id: cakeCategoryId, name: "Cake", parentId: tartCategoryId,
        }),
        saveCategory(prisma, managerActor, {
          ...categoryDefaults, id: tartCategoryId, name: "Tart", parentId: cakeCategoryId,
        }),
      ]);
      expect(changes.filter(result => result.status === "fulfilled")).toHaveLength(1);
      expect(changes.find(result => result.status === "rejected")?.reason).toMatchObject({
        code: "VALIDATION_ERROR",
      });
    });

    it("resolves category renames in product search and the POS catalog", async () => {
      const { prisma } = dbHandle;
      const product = await createProduct(prisma, managerActor, {
        sku: "CAT-101",
        name: "Danish",
        categoryId: cakeCategoryId,
        priceMinor: 10000,
        openingStock: 1,
      });

      await saveCategory(prisma, managerActor, {
        ...categoryDefaults,
        id: cakeCategoryId,
        name: "Oven Favorites",
      });

      const currentLabel = {
        id: product.id,
        categoryId: cakeCategoryId,
        category: "Oven Favorites",
      };
      const results = await listProducts(prisma, managerActor, {
        search: "oven FAVORITES",
        page: 99,
        pageSize: 1,
      });
      expect(results.items).toMatchObject([currentLabel]);
      const oldResults = await listProducts(prisma, managerActor, {
        search: "Cake",
      });
      expect(oldResults.items).toHaveLength(0);
      await expect(
        listActiveProductsForPos(prisma, cashierActor),
      ).resolves.toMatchObject([currentLabel]);
      await expect(
        lookupActiveProductBySku(prisma, cashierActor, { sku: product.sku }),
      ).resolves.toMatchObject(currentLabel);
    });

    it("retains existing assignments while a category is inactive and rejects new assignments", async () => {
      const { prisma } = dbHandle;
      const productInput = {
        sku: "CAT-201",
        name: "Danish",
        categoryId: cakeCategoryId,
        priceMinor: 10000,
      };
      const existing = await createProduct(prisma, managerActor, productInput);
      const other = await createProduct(prisma, managerActor, {
        ...productInput,
        sku: "CAT-202",
        categoryId: tartCategoryId,
      });

      await setCategoryActive(prisma, managerActor, {
        id: cakeCategoryId,
        active: false,
      });

      const updated = await updateProduct(prisma, managerActor, {
        ...productInput,
        id: existing.id,
        name: "Almond Danish",
      });
      expect(updated).toMatchObject({
        categoryId: cakeCategoryId,
        category: "Cake",
      });
      await expect(
        createProduct(prisma, managerActor, { ...productInput, sku: "CAT-203" }),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      await expect(
        updateProduct(prisma, managerActor, {
          ...productInput,
          id: other.id,
          sku: other.sku,
        }),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      const inactive = await listCategories(prisma, managerActor);
      expect(inactive.find(({ id }) => id === cakeCategoryId)?.active).toBe(
        false,
      );

      await setCategoryActive(prisma, managerActor, {
        id: cakeCategoryId,
        active: true,
      });
      await expect(
        updateProduct(prisma, managerActor, {
          ...productInput,
          id: other.id,
          sku: other.sku,
        }),
      ).resolves.toMatchObject({ categoryId: cakeCategoryId, category: "Cake" });
    });

    it("restricts category listing and mutations to managers", async () => {
      const { prisma } = dbHandle;
      const input = { ...categoryDefaults, name: "Bakery" };
      const toggle = { id: cakeCategoryId, active: false };
      await expect(listCategories(prisma, cashierActor)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(
        saveCategory(prisma, cashierActor, input),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        setCategoryActive(prisma, cashierActor, toggle),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(listCategories(prisma, null)).rejects.toMatchObject({
        code: "UNAUTHENTICATED",
      });
      await expect(saveCategory(prisma, null, input)).rejects.toMatchObject({
        code: "UNAUTHENTICATED",
      });
      await expect(
        setCategoryActive(prisma, null, toggle),
      ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    });
  });
});
