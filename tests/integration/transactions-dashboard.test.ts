import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import { getBangkokDateString } from "@/lib/time";
import { createProduct, updateProduct } from "@/modules/products/service";
import {
  getDashboardSummary,
  getSaleReceipt,
  listSales,
  voidSale,
} from "@/modules/sales/queries";
import { checkoutSale } from "@/modules/sales/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error(
    "TEST_DATABASE_URL is required for transactions/dashboard integration tests.",
  );
}

describe("Transactions, Void Workflow & Dashboard integration", () => {
  let dbHandle: CliDbHandle;
  let cakeCategoryId: string;
  let managerActor: AuthUser;
  let cashier1Actor: AuthUser;
  let cashier2Actor: AuthUser;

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
        "Category",
        "StoreSettings",
        "User"
      RESTART IDENTITY CASCADE
    `);

    cakeCategoryId = await createCategoryFixture(prisma, "Cake");

    await prisma.storeSettings.create({
      data: {
        id: "default",
        storeName: "Marvelle Cake Original",
        address: "Bangkok",
        contact: "02-000-0000",
        currency: "THB",
        timezone: "Asia/Bangkok",
        receiptFooter: "Original Footer",
      },
    });

    const mgr = await prisma.user.create({
      data: {
        username: "manager1",
        passwordHash: await hashPassword("ManagerPass123!"),
        role: "MANAGER",
      },
    });
    managerActor = { id: mgr.id, username: mgr.username, role: mgr.role };

    const c1 = await prisma.user.create({
      data: {
        username: "cashier1",
        passwordHash: await hashPassword("CashierPass123!"),
        role: "CASHIER",
      },
    });
    cashier1Actor = { id: c1.id, username: c1.username, role: c1.role };

    await prisma.shift.create({
      data: {
        cashierId: c1.id,
        cashierNameSnapshot: c1.username,
        status: "OPEN",
        openRequestId: `tx-open-${c1.id}`,
        openingCashMinor: 100000,
      },
    });

    const c2 = await prisma.user.create({
      data: {
        username: "cashier2",
        passwordHash: await hashPassword("CashierPass123!"),
        role: "CASHIER",
      },
    });
    cashier2Actor = { id: c2.id, username: c2.username, role: c2.role };

    await prisma.shift.create({
      data: {
        cashierId: c2.id,
        cashierNameSnapshot: c2.username,
        status: "OPEN",
        openRequestId: `tx-open-${c2.id}`,
        openingCashMinor: 100000,
      },
    });
  });

  it("lists only active products at their own reorder thresholds, even beyond the first 100 products", async () => {
    const { prisma } = dbHandle;
    await prisma.product.createMany({
      data: [
        ...Array.from({ length: 101 }, (_, index) => ({
          sku: "HEALTHY-" + index, name: "Healthy " + index, categoryId: cakeCategoryId,
          priceMinor: 5000, stockQty: 4, lowStockThreshold: 3,
        })),
        { sku: "REORDER", name: "Reorder", categoryId: cakeCategoryId, priceMinor: 5000, stockQty: 20, lowStockThreshold: 40 },
        { sku: "EMPTY", name: "Empty", categoryId: cakeCategoryId, priceMinor: 5000, stockQty: 0, lowStockThreshold: 0 },
        { sku: "INACTIVE", name: "Inactive", categoryId: cakeCategoryId, priceMinor: 5000, stockQty: 0, active: false },
      ],
    });

    const summary = await getDashboardSummary(prisma, managerActor);
    expect(summary.lowStockProductsCount).toBe(2);
    expect(summary.lowStockProducts).toMatchObject([
      { name: "Empty", stockQty: 0, lowStockThreshold: 0 },
      { name: "Reorder", stockQty: 20, lowStockThreshold: 40 },
    ]);
  });

  it("scopes cashiers to their own sales, blocks cashier void/dashboard, and keeps reprints immutable", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-101",
      name: "Pandan Chiffon",
      categoryId: cakeCategoryId,
      priceMinor: 16500,
      openingStock: 10,
    });

    const sale1 = await checkoutSale(prisma, cashier1Actor, {
      requestId: "req-tx-c1-001",
      items: [{ productId: product.id, qty: 1, expectedPriceMinor: 16500 }],
      cashReceivedMinor: 20000,
    });

    const sale2 = await checkoutSale(prisma, cashier2Actor, {
      requestId: "req-tx-c2-001",
      items: [{ productId: product.id, qty: 2, expectedPriceMinor: 16500 }],
      cashReceivedMinor: 40000,
    });

    // Cashier 1 sees only their own sale
    const c1List = await listSales(prisma, cashier1Actor);
    expect(c1List.items).toHaveLength(1);
    expect(c1List.items[0]?.id).toBe(sale1.saleId);

    // Cashier 1 cannot inspect cashier 2's receipt or void or view dashboard
    await expect(
      getSaleReceipt(prisma, cashier1Actor, sale2.saleId),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      voidSale(prisma, cashier1Actor, {
        saleId: sale1.saleId,
        reason: "Unauthorized void",
        refundConfirmed: true,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      getDashboardSummary(prisma, cashier1Actor),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Manager updates product price/name and store name AFTER sale1
    await updateProduct(prisma, managerActor, {
      id: product.id,
      sku: "MC-101",
      name: "Pandan Chiffon Renamed",
      categoryId: cakeCategoryId,
      priceMinor: 25000,
    });
    await prisma.storeSettings.update({
      where: { id: "default" },
      data: { storeName: "Marvelle Cake Renamed" },
    });

    // Reprint of sale1 preserves original immutable product & store snapshots
    const reprint = await getSaleReceipt(prisma, cashier1Actor, sale1.saleId);
    expect(reprint.storeSnapshot.storeName).toBe("Marvelle Cake Original");
    expect(reprint.items[0]?.nameSnapshot).toBe("Pandan Chiffon");
    expect(reprint.items[0]?.unitPriceMinor).toBe(16500);
    expect(reprint.totalMinor).toBe(16500);
  });

  it("voids a sale once with stock reversal, rejects double-void, and reconciles Dashboard with Transactions", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-202",
      name: "Marble Cake",
      categoryId: cakeCategoryId,
      priceMinor: 17500,
      openingStock: 10,
    });

    const sale1 = await checkoutSale(prisma, cashier1Actor, {
      requestId: "req-void-001",
      items: [{ productId: product.id, qty: 2, expectedPriceMinor: 17500 }],
      cashReceivedMinor: 40000,
    }); // 35000

    const sale2 = await checkoutSale(prisma, cashier2Actor, {
      requestId: "req-void-002",
      items: [{ productId: product.id, qty: 1, expectedPriceMinor: 17500 }],
      cashReceivedMinor: 20000,
    }); // 17500

    // Stock should be 10 - 2 - 1 = 7
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: product.id } }))
        .stockQty,
    ).toBe(7);

    // Void requires refundConfirmed === true
    await expect(
      voidSale(prisma, managerActor, {
        saleId: sale1.saleId,
        reason: "Customer cancelled",
        refundConfirmed: false,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    // Manager voids sale1 once
    const voided = await voidSale(prisma, managerActor, {
      saleId: sale1.saleId,
      reason: "Customer cancelled order",
      refundConfirmed: true,
    });
    expect(voided.status).toBe("VOIDED");
    expect(voided.voidReason).toBe("Customer cancelled order");

    // Stock reversed back: 7 + 2 = 9
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: product.id } }))
        .stockQty,
    ).toBe(9);

    // Second void attempt MUST fail with CONFLICT and NOT double-restore stock
    await expect(
      voidSale(prisma, managerActor, {
        saleId: sale1.saleId,
        reason: "Duplicate void attempt",
        refundConfirmed: true,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: product.id } }))
        .stockQty,
    ).toBe(9);

    // InventoryMovement sum reconciles exactly with Product.stockQty (10 - 2 - 1 + 2 = 9)
    const movements = await prisma.inventoryMovement.findMany({
      where: { productId: product.id },
    });
    expect(movements.reduce((acc, m) => acc + m.delta, 0)).toBe(9);

    // Dashboard reconciles 100% with Transaction history for today (Asia/Bangkok)
    const todayStr = getBangkokDateString();
    const dashboard = await getDashboardSummary(prisma, managerActor);
    const txToday = await listSales(prisma, managerActor, {
      fromDate: todayStr,
      toDate: todayStr,
    });

    expect(dashboard.todayCompletedSalesMinor).toBe(sale2.totalMinor);
    expect(dashboard.todayCompletedOrdersCount).toBe(1);
    expect(dashboard.todayVoidedSalesMinor).toBe(sale1.totalMinor);
    expect(dashboard.todayVoidedOrdersCount).toBe(1);
    expect(dashboard.activeProductsCount).toBe(1);

    expect(txToday.summary.completedTotalMinor).toBe(
      dashboard.todayCompletedSalesMinor,
    );
    expect(txToday.summary.completedCount).toBe(
      dashboard.todayCompletedOrdersCount,
    );
    expect(txToday.summary.voidedTotalMinor).toBe(
      dashboard.todayVoidedSalesMinor,
    );
    expect(txToday.summary.voidedCount).toBe(dashboard.todayVoidedOrdersCount);
  });
});
