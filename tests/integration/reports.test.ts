import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import { createProduct } from "@/modules/products/service";
import { randomUUID } from "node:crypto";
import { activateValuation } from "@/modules/costing/activation";
import { exportActivityCsv, exportSalesCsv, getSalesReport } from "@/modules/reports/service";
import { voidSale } from "@/modules/sales/queries";
import { checkoutSale } from "@/modules/sales/service";
import { openShift } from "@/modules/shifts/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error(
    "TEST_DATABASE_URL is required for reports integration tests.",
  );
}

describe("Sales Reports & CSV Export integration", () => {
  let dbHandle: CliDbHandle;
  let cakeCategoryId: string;
  let beverageCategoryId: string;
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
        "Ingredient",
        "CashMovement",
        "Shift",
        "AuditLog",
        "Payment",
        "SaleDiscount",
        "SaleItem",
        "InventoryMovement",
        "Sale",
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
    beverageCategoryId = await createCategoryFixture(prisma, "Beverage");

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

    const c1 = await prisma.user.create({
      data: {
        username: "cashier1",
        passwordHash: await hashPassword("CashierPass123!"),
        role: "CASHIER",
        active: true,
      },
    });
    cashier1Actor = { id: c1.id, username: c1.username, role: c1.role };

    const c2 = await prisma.user.create({
      data: {
        username: "cashier2",
        passwordHash: await hashPassword("CashierPass123!"),
        role: "CASHIER",
        active: true,
      },
    });
    cashier2Actor = { id: c2.id, username: c2.username, role: c2.role };
  });

  it("attributes sales, costs and reversals to their Bangkok days and actual drawers", async () => {
    const { prisma } = dbHandle;
    const p = await createProduct(prisma, managerActor, {
      sku: "RPT-COST", name: "=Cake", categoryId: cakeCategoryId, priceMinor: 100, openingStock: 4,
    });
    const drawer = await openShift(prisma, cashier1Actor, { requestId: randomUUID(), openingCashMinor: 500 });
    const sell = () => checkoutSale(prisma, cashier1Actor, {
      requestId: randomUUID(), items: [{ productId: p.id, qty: 1, expectedPriceMinor: 100 }], cashReceivedMinor: 100,
    });
    const legacy = await sell();
    await activateValuation(prisma, managerActor, {
      requestId: randomUUID(), verified: true, items: [{ productId: p.id, quantity: 3, valueMinor: "101" }],
    });
    const sale = await sell();
    const refundDrawer = await openShift(prisma, managerActor, { requestId: randomUUID(), openingCashMinor: 500 });
    await voidSale(prisma, managerActor, { saleId: sale.saleId, reason: "Complete return", refundConfirmed: true });
    const midnight = new Date("2026-10-02T17:00:00Z");
    await prisma.valuationActivation.updateMany({ data: {
      effectiveAt: new Date("2026-10-01T17:00:00Z"), businessDate: new Date("2026-10-02"),
    } });
    await prisma.sale.update({ where: { id: legacy.saleId }, data: { createdAt: new Date("2026-10-01") } });
    await prisma.sale.update({ where: { id: sale.saleId }, data: {
      createdAt: new Date(+midnight - 1), voidedAt: midnight, refundConfirmedAt: midnight,
    } });
    const read = async (fromDate: string, toDate = fromDate) =>
      (await getSalesReport(prisma, managerActor, { fromDate, toDate })).activity;
    expect(await read("2026-10-02")).toMatchObject({
      soldMinor: 100, refundMinor: 0, drawers: [{ shiftId: drawer.id, netMinor: 100 }],
      byDay: [{ date: "2026-10-02" }], stock: [{ available: 3, reserved: 0 }],
      cost: { knownCostMinor: "34", profitMinor: "66", marginPercent: "66.00" },
    });
    expect(await read("2026-10-03")).toMatchObject({
      soldMinor: 0, refundMinor: 100, drawers: [{ shiftId: refundDrawer.id, netMinor: -100 }],
      cost: { knownCostMinor: "-34", profitMinor: "-66" },
    });
    expect((await read("2026-10-02","2026-10-03")).cost).toMatchObject({ profitMinor: "0", marginPercent: null });
    expect((await read("2026-10-01","2026-10-02")).cost).toMatchObject({
      knownLines: 1, unknownLines: 1, profitMinor: null, marginPercent: null,
    });
    const range = { fromDate: "2026-10-03", toDate: "2026-10-03" };
    const { csv } = await exportActivityCsv(prisma, managerActor, range);
    expect(csv).toContain("cash," + refundDrawer.id + ",netMinor,-100");
    expect(csv).toContain("'=Cake");
    expect(csv).toContain("cash," + refundDrawer.id + ",cashierName,manager1");
    // Even a stray imported cost on a sale before activation must not count as covered.
    await prisma.saleItem.updateMany({ where: { saleId: legacy.saleId }, data: { cogsMinor: BigInt(40) } });
    expect((await read("2026-10-01","2026-10-02")).cost).toMatchObject({
      unknownLines: 1, knownCostMinor: "34", profitMinor: null,
    });
    await prisma.saleItem.updateMany({ where: { saleId: legacy.saleId }, data: { cogsMinor: null } });
    await prisma.sale.update({ where: { id: sale.saleId }, data: { refundConfirmedAt: null } });
    expect((await read("2026-10-03")).drawers).toMatchObject([{ shiftId: null, netMinor: -100 }]);
    await expect(exportActivityCsv(prisma, cashier1Actor, range)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("reconciles gross, completed, voided, net sales and all breakdowns across completed and voided sales", async () => {
    const { prisma } = dbHandle;

    const cake = await createProduct(prisma, managerActor, {
      sku: "MC-RPT-CAKE",
      name: "เค้กใบเตยชิฟฟ่อน",
      categoryId: cakeCategoryId,
      priceMinor: 20000,
      openingStock: 20,
    });
    const drink = await createProduct(prisma, managerActor, {
      sku: "MC-RPT-DRINK",
      name: "Iced Matcha",
      categoryId: beverageCategoryId,
      priceMinor: 8000,
      openingStock: 20,
    });

    const shift1 = await openShift(prisma, cashier1Actor, {
      requestId: "req-rpt-shift-1",
      openingCashMinor: 100000,
    });
    const shift2 = await openShift(prisma, cashier2Actor, {
      requestId: "req-rpt-shift-2",
      openingCashMinor: 50000,
    });

    // Cashier 1 completed sale: 2 * 20000 + 1 * 8000 = 48000
    await checkoutSale(prisma, cashier1Actor, {
      requestId: "req-rpt-sale-1",
      items: [
        { productId: cake.id, qty: 2, expectedPriceMinor: 20000 },
        { productId: drink.id, qty: 1, expectedPriceMinor: 8000 },
      ],
      cashReceivedMinor: 50000,
    });

    // Cashier 1 voided sale: 1 * 20000 = 20000
    const voidedSale = await checkoutSale(prisma, cashier1Actor, {
      requestId: "req-rpt-sale-2",
      items: [{ productId: cake.id, qty: 1, expectedPriceMinor: 20000 }],
      cashReceivedMinor: 20000,
    });
    await voidSale(prisma, managerActor, {
      saleId: voidedSale.saleId,
      reason: "Customer changed mind",
      refundConfirmed: true,
    });

    // Cashier 2 completed sale: 3 * 8000 = 24000
    await checkoutSale(prisma, cashier2Actor, {
      requestId: "req-rpt-sale-3",
      items: [{ productId: drink.id, qty: 3, expectedPriceMinor: 8000 }],
      cashReceivedMinor: 25000,
    });

    const report = await getSalesReport(prisma, managerActor, {});

    // Totals: gross = 48000 + 20000 + 24000 = 92000
    // completed = 48000 + 24000 = 72000
    // voided = 20000
    // net = completed = 72000
    expect(report.summary.grossSalesMinor).toBe(92000);
    expect(report.summary.completedSalesMinor).toBe(72000);
    expect(report.summary.voidedSalesMinor).toBe(20000);
    expect(report.summary.netSalesMinor).toBe(72000);

    // Breakdown arrays populated and reconcile with completed/net totals
    expect(report.byProduct).toHaveLength(2);
    expect(report.byCategory).toHaveLength(2);
    expect(report.byCashier).toHaveLength(2);
    expect(report.byShift).toHaveLength(2);

    const sumProductNet = report.byProduct.reduce(
      (sum, row) => sum + row.revenueMinor,
      0,
    );
    const sumCategoryNet = report.byCategory.reduce(
      (sum, row) => sum + row.revenueMinor,
      0,
    );
    const sumCashierNet = report.byCashier.reduce(
      (sum, row) => sum + row.completedMinor,
      0,
    );
    const sumShiftNet = report.byShift.reduce(
      (sum, row) => sum + row.completedMinor,
      0,
    );

    expect(sumProductNet).toBe(72000);
    expect(sumCategoryNet).toBe(72000);
    expect(sumCashierNet).toBe(72000);
    expect(sumShiftNet).toBe(72000);

    const shift1Row = report.byShift.find((row) => row.shiftId === shift1.id);
    const shift2Row = report.byShift.find((row) => row.shiftId === shift2.id);
    expect(shift1Row?.completedMinor).toBe(48000);
    expect(shift2Row?.completedMinor).toBe(24000);
  });

  it("forbids cashiers from calling getSalesReport and exportSalesCsv", async () => {
    const { prisma } = dbHandle;

    await expect(
      getSalesReport(prisma, cashier1Actor, {}),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      exportSalesCsv(prisma, cashier1Actor, {}),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("respects the Asia/Bangkok midnight boundary when filtering by date", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-RPT-MID",
      name: "Midnight Cake",
      categoryId: cakeCategoryId,
      priceMinor: 15000,
      openingStock: 10,
    });

    await openShift(prisma, cashier1Actor, {
      requestId: "req-rpt-mid-shift",
      openingCashMinor: 50000,
    });

    const saleDay1 = await checkoutSale(prisma, cashier1Actor, {
      requestId: "req-rpt-mid-sale-1",
      items: [{ productId: product.id, qty: 1, expectedPriceMinor: 15000 }],
      cashReceivedMinor: 15000,
    });
    const saleDay2 = await checkoutSale(prisma, cashier1Actor, {
      requestId: "req-rpt-mid-sale-2",
      items: [{ productId: product.id, qty: 2, expectedPriceMinor: 15000 }],
      cashReceivedMinor: 30000,
    });

    // 2026-12-19T16:59:59.000Z === 2026-12-19 23:59:59 Asia/Bangkok
    await prisma.sale.update({
      where: { id: saleDay1.saleId },
      data: { createdAt: new Date("2026-12-19T16:59:59.000Z") },
    });
    // 2026-12-19T17:00:00.000Z === 2026-12-20 00:00:00 Asia/Bangkok
    await prisma.sale.update({
      where: { id: saleDay2.saleId },
      data: { createdAt: new Date("2026-12-19T17:00:00.000Z") },
    });

    const reportDay1 = await getSalesReport(prisma, managerActor, {
      fromDate: "2026-12-19",
      toDate: "2026-12-19",
    });
    expect(reportDay1.summary.completedSalesMinor).toBe(15000);
    expect(reportDay1.summary.grossSalesMinor).toBe(15000);

    const reportDay2 = await getSalesReport(prisma, managerActor, {
      fromDate: "2026-12-20",
      toDate: "2026-12-20",
    });
    expect(reportDay2.summary.completedSalesMinor).toBe(30000);
    expect(reportDay2.summary.grossSalesMinor).toBe(30000);
  });

  it("exports UTF-8 BOM CSV, sanitizes formula injection in voidReason, and never leaks secrets", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-RPT-CSV",
      name: "เค้กใบเตยชิฟฟ่อน",
      categoryId: cakeCategoryId,
      priceMinor: 12000,
      openingStock: 10,
    });

    await openShift(prisma, cashier1Actor, {
      requestId: "req-rpt-csv-shift",
      openingCashMinor: 50000,
    });

    const sale = await checkoutSale(prisma, cashier1Actor, {
      requestId: "req-rpt-csv-sale",
      items: [{ productId: product.id, qty: 1, expectedPriceMinor: 12000 }],
      cashReceivedMinor: 12000,
    });

    await voidSale(prisma, managerActor, {
      saleId: sale.saleId,
      reason: "=cmd|' /C calc'!A0",
      refundConfirmed: true,
    });

    const exported = await exportSalesCsv(prisma, managerActor, {});
    expect(exported.rowCount).toBe(1);
    expect(exported.filename).toMatch(/\.csv$/i);
    expect(exported.csv.startsWith("\uFEFF")).toBe(true);
    expect(exported.csv).toContain("'=cmd|' /C calc'!A0");
    expect(exported.csv).not.toContain("passwordHash");
    expect(exported.csv).not.toContain("tokenHash");
    expect(exported.csv.toLowerCase()).not.toContain("scrypt");
  });

  it("rejects invalid date ranges with VALIDATION_ERROR", async () => {
    const { prisma } = dbHandle;

    // fromDate > toDate
    await expect(
      getSalesReport(prisma, managerActor, {
        fromDate: "2026-12-20",
        toDate: "2026-12-19",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    await expect(
      exportSalesCsv(prisma, managerActor, {
        fromDate: "2026-12-20",
        toDate: "2026-12-19",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    // Span > 366 days
    await expect(
      getSalesReport(prisma, managerActor, {
        fromDate: "2025-01-01",
        toDate: "2026-01-05",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    await expect(
      exportSalesCsv(prisma, managerActor, {
        fromDate: "2025-01-01",
        toDate: "2026-01-05",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
