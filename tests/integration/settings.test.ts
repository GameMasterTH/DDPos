import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import { createProduct } from "@/modules/products/service";
import { checkoutSale } from "@/modules/sales/service";
import {
  getStoreSettings,
  updateStoreSettings,
} from "@/modules/settings/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error("TEST_DATABASE_URL is required for settings integration tests.");
}

describe("StoreSettings management & currency lock integration", () => {
  let dbHandle: CliDbHandle;
  let cakeCategoryId: string;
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

    const mgr = await prisma.user.create({
      data: {
        username: "manager1",
        passwordHash: await hashPassword("ManagerPass123!"),
        role: "MANAGER",
      },
    });
    managerActor = { id: mgr.id, username: mgr.username, role: mgr.role };

    const csh = await prisma.user.create({
      data: {
        username: "cashier1",
        passwordHash: await hashPassword("CashierPass123!"),
        role: "CASHIER",
      },
    });
    cashierActor = { id: csh.id, username: csh.username, role: csh.role };

    await prisma.shift.create({
      data: {
        cashierId: csh.id,
        cashierNameSnapshot: csh.username,
        status: "OPEN",
        openRequestId: `settings-open-${csh.id}`,
        openingCashMinor: 100000,
      },
    });
  });

  it("allows managers to update store settings, rejects cashiers and invalid timezones, and locks currency after first sale", async () => {
    const { prisma } = dbHandle;

    // Cashier blocked
    await expect(
      getStoreSettings(prisma, cashierActor),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Invalid timezone rejected
    await expect(
      updateStoreSettings(prisma, managerActor, {
        storeName: "Marvelle Cake",
        address: "Bangkok",
        contact: "02-000-0000",
        receiptFooter: "Thank you",
        timezone: "Invalid/Zone",
        currency: "THB",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    // Valid update before any sales
    const saved = await updateStoreSettings(prisma, managerActor, {
      storeName: "Marvelle Cake Flagship",
      address: "123 Sukhumvit, Bangkok",
      contact: "02-123-4567",
      receiptFooter: "Freshly Baked Daily",
      timezone: "Asia/Bangkok",
      currency: "THB",
    });
    expect(saved.storeName).toBe("Marvelle Cake Flagship");
    expect(saved.currencyLocked).toBe(false);

    // Record first sale -> currency becomes locked
    const product = await createProduct(prisma, managerActor, {
      sku: "MC-SET-1",
      name: "Pandan Chiffon",
      categoryId: cakeCategoryId,
      priceMinor: 16500,
      openingStock: 5,
    });
    await checkoutSale(prisma, cashierActor, {
      requestId: "req-settings-lock-001",
      items: [{ productId: product.id, qty: 1, expectedPriceMinor: 16500 }],
      cashReceivedMinor: 20000,
    });

    const loaded = await getStoreSettings(prisma, managerActor);
    expect(loaded.currencyLocked).toBe(true);

    // Changing currency after a sale exists -> CONFLICT
    await expect(
      updateStoreSettings(prisma, managerActor, {
        storeName: "Marvelle Cake Flagship",
        address: "123 Sukhumvit, Bangkok",
        contact: "02-123-4567",
        receiptFooter: "Freshly Baked Daily",
        timezone: "Asia/Bangkok",
        currency: "USD",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Updating non-currency fields while keeping THB still succeeds
    const updatedAfterSale = await updateStoreSettings(prisma, managerActor, {
      storeName: "Marvelle Cake Sukhumvit",
      address: "123 Sukhumvit, Bangkok",
      contact: "02-123-4567",
      receiptFooter: "Thank you!",
      timezone: "Asia/Bangkok",
      currency: "THB",
    });
    expect(updatedAfterSale.storeName).toBe("Marvelle Cake Sukhumvit");
    expect(updatedAfterSale.currency).toBe("THB");
    expect(updatedAfterSale.currencyLocked).toBe(true);
  });
});
