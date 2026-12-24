import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import { getBangkokDateString } from "@/lib/time";
import { createProduct, listActiveProductsForPos, lookupActiveProductBySku } from "@/modules/products/service";
import {
  createPromotion,
  setBundleComponents,
} from "@/modules/promotions/service";
import { getSalesReport } from "@/modules/reports/service";
import { voidSale } from "@/modules/sales/queries";
import { checkoutSale } from "@/modules/sales/service";
import { computeShiftDrawerTotals, openShift } from "@/modules/shifts/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error(
    "TEST_DATABASE_URL is required for promotions integration tests.",
  );
}

describe("Promotions (Buy-4-Get-1) & Virtual-SKU Bundles integration", () => {
  let dbHandle: CliDbHandle;
  let cakeCategoryId: string;
  let beverageCategoryId: string;
  let bundleCategoryId: string;
  let managerActor: AuthUser;
  let cashierActor: AuthUser;
  let shiftId: string;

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
    beverageCategoryId = await createCategoryFixture(prisma, "Beverage");
    bundleCategoryId = await createCategoryFixture(prisma, "Bundle");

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

    const shift = await openShift(prisma, cashierActor, {
      requestId: `promo-open-${csh.id}`,
      openingCashMinor: 100000,
    });
    shiftId = shift.id;
  });

  it("checks out Buy-4-Get-1 at qty 4, 5, and 10, cutting exact stock and persisting SaleDiscount snapshots", async () => {
    const { prisma } = dbHandle;

    const cake = await createProduct(prisma, managerActor, {
      sku: "PROMO-CAKE-1",
      name: "Pandan Cupcake",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 30,
    });

    const promo = await createPromotion(prisma, managerActor, {
      name: "Cupcake Buy 4 Get 1",
      type: "BUY_X_GET_Y",
      productId: cake.id,
      buyQty: 4,
      freeQty: 1,
    });

    // qty 4 => total 40000, discount 0
    const r4 = await checkoutSale(prisma, cashierActor, {
      requestId: "req-b4g1-qty4",
      items: [{ productId: cake.id, qty: 4, expectedPriceMinor: 10000 }],
      cashReceivedMinor: 40000,
      expectedDiscountMinor: 0,
    });
    expect(r4.totalMinor).toBe(40000);
    const sale4 = await prisma.sale.findUniqueOrThrow({
      where: { id: r4.saleId },
      include: { discounts: true },
    });
    expect(sale4.grossTotalMinor).toBe(40000);
    expect(sale4.discountTotalMinor).toBe(0);
    expect(sale4.totalMinor).toBe(40000);
    expect(sale4.discounts).toHaveLength(0);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: cake.id } }))
        .stockQty,
    ).toBe(26);

    // qty 5 => total 40000, discount 10000
    const r5 = await checkoutSale(prisma, cashierActor, {
      requestId: "req-b4g1-qty5",
      items: [{ productId: cake.id, qty: 5, expectedPriceMinor: 10000 }],
      cashReceivedMinor: 50000,
      expectedDiscountMinor: 10000,
    });
    expect(r5.totalMinor).toBe(40000);
    const sale5 = await prisma.sale.findUniqueOrThrow({
      where: { id: r5.saleId },
      include: { discounts: true },
    });
    expect(sale5.grossTotalMinor).toBe(50000);
    expect(sale5.discountTotalMinor).toBe(10000);
    expect(sale5.totalMinor).toBe(40000);
    expect(sale5.discounts).toHaveLength(1);
    expect(sale5.discounts[0]?.promotionId).toBe(promo.id);
    expect(sale5.discounts[0]?.discountMinor).toBe(10000);
    expect(sale5.discounts[0]?.promotionNameSnapshot).toBe("Cupcake Buy 4 Get 1");
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: cake.id } }))
        .stockQty,
    ).toBe(21);

    // qty 10 => total 80000, discount 20000
    const r10 = await checkoutSale(prisma, cashierActor, {
      requestId: "req-b4g1-qty10",
      items: [{ productId: cake.id, qty: 10, expectedPriceMinor: 10000 }],
      cashReceivedMinor: 100000,
      expectedDiscountMinor: 20000,
    });
    expect(r10.totalMinor).toBe(80000);
    const sale10 = await prisma.sale.findUniqueOrThrow({
      where: { id: r10.saleId },
      include: { discounts: true },
    });
    expect(sale10.grossTotalMinor).toBe(100000);
    expect(sale10.discountTotalMinor).toBe(20000);
    expect(sale10.totalMinor).toBe(80000);
    expect(sale10.discounts).toHaveLength(1);
    expect(sale10.discounts[0]?.discountMinor).toBe(20000);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: cake.id } }))
        .stockQty,
    ).toBe(11);
  });

  it("throws OUT_OF_STOCK and rolls back atomically when stock is insufficient for the free gift unit", async () => {
    const { prisma } = dbHandle;

    const cake = await createProduct(prisma, managerActor, {
      sku: "PROMO-LOW-1",
      name: "Limited Tart",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 4,
    });

    await createPromotion(prisma, managerActor, {
      name: "Tart Buy 4 Get 1",
      type: "BUY_X_GET_Y",
      productId: cake.id,
      buyQty: 4,
      freeQty: 1,
    });

    await expect(
      checkoutSale(prisma, cashierActor, {
        requestId: "req-b4g1-oos",
        items: [{ productId: cake.id, qty: 5, expectedPriceMinor: 10000 }],
        cashReceivedMinor: 40000,
        expectedDiscountMinor: 10000,
      }),
    ).rejects.toMatchObject({ code: "OUT_OF_STOCK" });

    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: cake.id } }))
        .stockQty,
    ).toBe(4);
    expect(await prisma.sale.count()).toBe(0);
    expect(await prisma.saleDiscount.count()).toBe(0);
  });

  it("throws PRICE_CHANGED when expectedDiscountMinor is tampered without creating a sale or decrementing stock", async () => {
    const { prisma } = dbHandle;

    const cake = await createProduct(prisma, managerActor, {
      sku: "PROMO-TAMPER-1",
      name: "Tamper Test Cake",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 10,
    });

    await createPromotion(prisma, managerActor, {
      name: "Buy 4 Get 1",
      type: "BUY_X_GET_Y",
      productId: cake.id,
      buyQty: 4,
      freeQty: 1,
    });

    await expect(
      checkoutSale(prisma, cashierActor, {
        requestId: "req-b4g1-tampered",
        items: [{ productId: cake.id, qty: 5, expectedPriceMinor: 10000 }],
        cashReceivedMinor: 40000,
        expectedDiscountMinor: 25000,
      }),
    ).rejects.toMatchObject({ code: "PRICE_CHANGED" });

    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: cake.id } }))
        .stockQty,
    ).toBe(10);
    expect(await prisma.sale.count()).toBe(0);
  });

  it("restores all 5 units (paid + free) strictly once when voiding a Buy-4-Get-1 sale", async () => {
    const { prisma } = dbHandle;

    const cake = await createProduct(prisma, managerActor, {
      sku: "PROMO-VOID-1",
      name: "Void Test Cupcake",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 5,
    });

    await createPromotion(prisma, managerActor, {
      name: "Buy 4 Get 1",
      type: "BUY_X_GET_Y",
      productId: cake.id,
      buyQty: 4,
      freeQty: 1,
    });

    const receipt = await checkoutSale(prisma, cashierActor, {
      requestId: "req-b4g1-void",
      items: [{ productId: cake.id, qty: 5, expectedPriceMinor: 10000 }],
      cashReceivedMinor: 40000,
      expectedDiscountMinor: 10000,
    });

    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: cake.id } }))
        .stockQty,
    ).toBe(0);

    await voidSale(prisma, managerActor, {
      saleId: receipt.saleId,
      reason: "Customer cancelled",
      refundConfirmed: true,
    });

    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: cake.id } }))
        .stockQty,
    ).toBe(5);

    // Second void is rejected so stock cannot be double-restored
    await expect(
      voidSale(prisma, managerActor, {
        saleId: receipt.saleId,
        reason: "Duplicate void attempt",
        refundConfirmed: true,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: cake.id } }))
        .stockQty,
    ).toBe(5);
  });

  it("handles virtual-SKU bundles by decrementing and restoring only component SKUs and storing bundleComponentsSnapshot", async () => {
    const { prisma } = dbHandle;

    const compA = await createProduct(prisma, managerActor, {
      sku: "COMP-CAKE-A",
      name: "Chocolate Slice",
      categoryId: cakeCategoryId,
      priceMinor: 12000,
      openingStock: 10,
    });
    const compB = await createProduct(prisma, managerActor, {
      sku: "COMP-DRINK-B",
      name: "Iced Tea",
      categoryId: beverageCategoryId,
      priceMinor: 6000,
      openingStock: 10,
    });
    const bundle = await createProduct(prisma, managerActor, {
      sku: "BUNDLE-SET-1",
      name: "Afternoon Tea Set",
      categoryId: bundleCategoryId,
      priceMinor: 25000,
      openingStock: 0,
    });

    await setBundleComponents(prisma, managerActor, {
      bundleProductId: bundle.id,
      components: [
        { componentProductId: compA.id, qty: 2 },
        { componentProductId: compB.id, qty: 1 },
      ],
    });

    const listed = (await listActiveProductsForPos(prisma, managerActor)).find((p) => p.id === bundle.id);
    const scanned = await lookupActiveProductBySku(prisma, managerActor, { sku: bundle.sku });
    for (const result of [listed, scanned]) {
      expect(result).toMatchObject({ stockQty: 5, stockParts: expect.arrayContaining([
        { productId: compA.id, qty: 2, available: 10 },
        { productId: compB.id, qty: 1, available: 10 },
      ]) });
    }

    // Sell 2 bundles => compA -4, compB -2, bundle stock unchanged (0)
    const receipt = await checkoutSale(prisma, cashierActor, {
      requestId: "req-bundle-sell-1",
      items: [{ productId: bundle.id, qty: 2, expectedPriceMinor: 25000 }],
      cashReceivedMinor: 50000,
    });

    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: bundle.id } }))
        .stockQty,
    ).toBe(0);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: compA.id } }))
        .stockQty,
    ).toBe(6);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: compB.id } }))
        .stockQty,
    ).toBe(8);

    const saleItem = await prisma.saleItem.findFirstOrThrow({
      where: { saleId: receipt.saleId, productId: bundle.id },
    });
    expect(saleItem.bundleComponentsSnapshot).not.toBeNull();

    // Void bundle sale => restores ONLY component SKUs, virtual bundle stays 0
    await voidSale(prisma, managerActor, {
      saleId: receipt.saleId,
      reason: "Wrong order",
      refundConfirmed: true,
    });

    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: bundle.id } }))
        .stockQty,
    ).toBe(0);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: compA.id } }))
        .stockQty,
    ).toBe(10);
    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: compB.id } }))
        .stockQty,
    ).toBe(10);
  });

  it("blocks CASHIER from createPromotion and setBundleComponents with FORBIDDEN", async () => {
    const { prisma } = dbHandle;

    const p1 = await createProduct(prisma, managerActor, {
      sku: "RBAC-BUNDLE-1",
      name: "RBAC Bundle",
      categoryId: bundleCategoryId,
      priceMinor: 20000,
      openingStock: 0,
    });
    const p2 = await createProduct(prisma, managerActor, {
      sku: "RBAC-COMP-1",
      name: "RBAC Component",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 10,
    });

    await expect(
      createPromotion(prisma, cashierActor, {
        name: "Unauthorized Promo",
        type: "BUY_X_GET_Y",
        productId: p2.id,
        buyQty: 4,
        freeQty: 1,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      setBundleComponents(prisma, cashierActor, {
        bundleProductId: p1.id,
        components: [{ componentProductId: p2.id, qty: 1 }],
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("reconciles sales report and shift drawer on net paid total (40000 for 5 units of ฿100 Buy-4-Get-1)", async () => {
    const { prisma } = dbHandle;

    const cake = await createProduct(prisma, managerActor, {
      sku: "PROMO-REC-1",
      name: "Reconcile Cupcake",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 20,
    });

    await createPromotion(prisma, managerActor, {
      name: "Buy 4 Get 1",
      type: "BUY_X_GET_Y",
      productId: cake.id,
      buyQty: 4,
      freeQty: 1,
    });

    await checkoutSale(prisma, cashierActor, {
      requestId: "req-b4g1-reconcile",
      items: [{ productId: cake.id, qty: 5, expectedPriceMinor: 10000 }],
      cashReceivedMinor: 40000,
      expectedDiscountMinor: 10000,
    });

    const today = getBangkokDateString(new Date());
    const report = await getSalesReport(prisma, managerActor, {
      fromDate: today,
      toDate: today,
    });
    expect(report.summary.completedSalesMinor).toBe(40000);
    expect(report.summary.netSalesMinor).toBe(40000);
    expect(report.summary.completedCount).toBe(1);

    const drawer = await computeShiftDrawerTotals(prisma, shiftId, 100000);
    expect(drawer.cashSalesMinor).toBe(40000);
    expect(drawer.cashSalesCount).toBe(1);
    expect(drawer.expectedCashMinor).toBe(140000);
  });
});
