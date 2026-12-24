import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import {
  createConversionRule,
  executeStockConversion,
  setConversionRuleActive,
} from "@/modules/inventory/conversion";
import { createProduct, updateProduct } from "@/modules/products/service";
import { getDashboardSummary, voidSale } from "@/modules/sales/queries";
import { checkoutSale } from "@/modules/sales/service";
import { listLowStockReorderProducts } from "@/modules/suppliers/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error(
    "TEST_DATABASE_URL is required for conversion integration tests.",
  );
}

describe("Product Units, Variants & Inventory Conversion integration", () => {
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
        openRequestId: `conversion-open-${csh.id}`,
        openingCashMinor: 100000,
      },
    });
  });

  it("e7-5: converts whole cakes to slices, sells slices with unit snapshot, and voids without changing whole stock", async () => {
    const { prisma } = dbHandle;

    const wholeCake = await createProduct(prisma, managerActor, {
      sku: "CAKE-WHOLE-1",
      name: "Strawberry Shortcake Whole",
      categoryId: cakeCategoryId,
      priceMinor: 80000,
      openingStock: 3,
      unitName: "whole",
      variantGroup: "strawberry-shortcake",
      lowStockThreshold: 2,
    });

    const sliceCake = await createProduct(prisma, managerActor, {
      sku: "CAKE-SLICE-1",
      name: "Strawberry Shortcake Slice",
      categoryId: cakeCategoryId,
      priceMinor: 12000,
      openingStock: 0,
      unitName: "slice",
      variantGroup: "strawberry-shortcake",
      lowStockThreshold: 10,
    });

    const rule = await createConversionRule(prisma, managerActor, {
      sourceProductId: wholeCake.id,
      targetProductId: sliceCake.id,
      outputQtyPerSource: 8,
    });

    await executeStockConversion(prisma, managerActor, {
      requestId: "conv-req-e7-5-001",
      ruleId: rule.id,
      sourceQty: 1,
      reason: "Morning cake slicing",
    });

    const afterConvertWhole = await prisma.product.findUniqueOrThrow({
      where: { id: wholeCake.id },
      select: { stockQty: true },
    });
    const afterConvertSlice = await prisma.product.findUniqueOrThrow({
      where: { id: sliceCake.id },
      select: { stockQty: true },
    });
    expect(afterConvertWhole.stockQty).toBe(2);
    expect(afterConvertSlice.stockQty).toBe(8);

    const receipt = await checkoutSale(prisma, cashierActor, {
      requestId: "sale-req-e7-5-001",
      items: [
        {
          productId: sliceCake.id,
          qty: 3,
          expectedPriceMinor: 12000,
        },
      ],
      cashReceivedMinor: 50000,
    });

    const saleItem = await prisma.saleItem.findFirstOrThrow({
      where: { saleId: receipt.saleId, productId: sliceCake.id },
    });
    expect(saleItem.unitNameSnapshot).toBe("slice");

    const afterSaleSlice = await prisma.product.findUniqueOrThrow({
      where: { id: sliceCake.id },
      select: { stockQty: true },
    });
    expect(afterSaleSlice.stockQty).toBe(5);

    await voidSale(prisma, managerActor, {
      saleId: receipt.saleId,
      reason: "Customer changed mind",
      refundConfirmed: true,
    });

    const afterVoidWhole = await prisma.product.findUniqueOrThrow({
      where: { id: wholeCake.id },
      select: { stockQty: true },
    });
    const afterVoidSlice = await prisma.product.findUniqueOrThrow({
      where: { id: sliceCake.id },
      select: { stockQty: true },
    });
    expect(afterVoidSlice.stockQty).toBe(8);
    expect(afterVoidWhole.stockQty).toBe(2);
  });

  it("serializes concurrent checkoutSale and executeStockConversion so only one succeeds without negative stock", async () => {
    const { prisma } = dbHandle;

    const wholeCake = await createProduct(prisma, managerActor, {
      sku: "CAKE-CONC-WHOLE",
      name: "Chocolate Cake Whole",
      categoryId: cakeCategoryId,
      priceMinor: 90000,
      openingStock: 2,
      unitName: "whole",
      lowStockThreshold: 1,
    });

    const sliceCake = await createProduct(prisma, managerActor, {
      sku: "CAKE-CONC-SLICE",
      name: "Chocolate Cake Slice",
      categoryId: cakeCategoryId,
      priceMinor: 13000,
      openingStock: 0,
      unitName: "slice",
      lowStockThreshold: 5,
    });

    const rule = await createConversionRule(prisma, managerActor, {
      sourceProductId: wholeCake.id,
      targetProductId: sliceCake.id,
      outputQtyPerSource: 8,
    });

    const results = await Promise.allSettled([
      checkoutSale(prisma, cashierActor, {
        requestId: "conc-sale-req-001",
        items: [
          {
            productId: wholeCake.id,
            qty: 2,
            expectedPriceMinor: 90000,
          },
        ],
        cashReceivedMinor: 180000,
      }),
      executeStockConversion(prisma, managerActor, {
        requestId: "conc-conv-req-001",
        ruleId: rule.id,
        sourceQty: 2,
        reason: "Slice remaining cakes",
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ code: "OUT_OF_STOCK" });

    const finalWhole = await prisma.product.findUniqueOrThrow({
      where: { id: wholeCake.id },
      select: { stockQty: true },
    });
    const finalSlice = await prisma.product.findUniqueOrThrow({
      where: { id: sliceCake.id },
      select: { stockQty: true },
    });

    expect(finalWhole.stockQty).toBeGreaterThanOrEqual(0);
    expect(finalSlice.stockQty).toBeGreaterThanOrEqual(0);

    const wholeLedger = await prisma.inventoryMovement.aggregate({
      where: { productId: wholeCake.id },
      _sum: { delta: true },
    });
    const sliceLedger = await prisma.inventoryMovement.aggregate({
      where: { productId: sliceCake.id },
      _sum: { delta: true },
    });

    expect(wholeLedger._sum.delta ?? 0).toBe(finalWhole.stockQty);
    expect(sliceLedger._sum.delta ?? 0).toBe(finalSlice.stockQty);
  });

  it("supports idempotent retries, rejects mismatched requestId payload with CONFLICT, and rolls back on insufficient source stock", async () => {
    const { prisma } = dbHandle;

    const wholeCake = await createProduct(prisma, managerActor, {
      sku: "CAKE-IDEM-WHOLE",
      name: "Matcha Cake Whole",
      categoryId: cakeCategoryId,
      priceMinor: 85000,
      openingStock: 2,
      unitName: "whole",
    });

    const sliceCake = await createProduct(prisma, managerActor, {
      sku: "CAKE-IDEM-SLICE",
      name: "Matcha Cake Slice",
      categoryId: cakeCategoryId,
      priceMinor: 12500,
      openingStock: 0,
      unitName: "slice",
    });

    const rule = await createConversionRule(prisma, managerActor, {
      sourceProductId: wholeCake.id,
      targetProductId: sliceCake.id,
      outputQtyPerSource: 6,
    });

    const first = await executeStockConversion(prisma, managerActor, {
      requestId: "idem-conv-req-001",
      ruleId: rule.id,
      sourceQty: 1,
      reason: "Slice one cake",
    });

    const retry = await executeStockConversion(prisma, managerActor, {
      requestId: "idem-conv-req-001",
      ruleId: rule.id,
      sourceQty: 1,
      reason: "Slice one cake",
    });

    expect(retry.id).toBe(first.id);

    await expect(
      executeStockConversion(prisma, managerActor, {
        requestId: "idem-conv-req-001",
        ruleId: rule.id,
        sourceQty: 2,
        reason: "Slice one cake",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const movementsBeforeFail = await prisma.inventoryMovement.count();

    await expect(
      executeStockConversion(prisma, managerActor, {
        requestId: "insufficient-conv-req-001",
        ruleId: rule.id,
        sourceQty: 5,
        reason: "Too many cakes",
      }),
    ).rejects.toMatchObject({ code: "OUT_OF_STOCK" });

    const movementsAfterFail = await prisma.inventoryMovement.count();
    expect(movementsAfterFail).toBe(movementsBeforeFail);

    const failedConversion = await prisma.stockConversion.findUnique({
      where: { requestId: "insufficient-conv-req-001" },
    });
    expect(failedConversion).toBeNull();
    const last = { requestId: "idem-conv-last-unit", ruleId: rule.id, sourceQty: 1, reason: "Last cake" };
    const results = await Promise.all([executeStockConversion(prisma, managerActor, last),
      executeStockConversion(prisma, managerActor, last)]);
    expect(results[0].id).toBe(results[1].id);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: wholeCake.id } })).toMatchObject({ stockQty: 0 });
  });

  it("blocks conversion on deactivated rule and preserves historical unit snapshots after renaming Product.unitName", async () => {
    const { prisma } = dbHandle;

    const wholeCake = await createProduct(prisma, managerActor, {
      sku: "CAKE-SNAP-WHOLE",
      name: "Vanilla Cake Whole",
      categoryId: cakeCategoryId,
      priceMinor: 70000,
      openingStock: 2,
      unitName: "whole",
    });

    const sliceCake = await createProduct(prisma, managerActor, {
      sku: "CAKE-SNAP-SLICE",
      name: "Vanilla Cake Slice",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 0,
      unitName: "slice",
    });

    const rule = await createConversionRule(prisma, managerActor, {
      sourceProductId: wholeCake.id,
      targetProductId: sliceCake.id,
      outputQtyPerSource: 8,
    });

    const conversion = await executeStockConversion(prisma, managerActor, {
      requestId: "snap-conv-req-001",
      ruleId: rule.id,
      sourceQty: 1,
      reason: "Slice for display",
    });

    const receipt = await checkoutSale(prisma, cashierActor, {
      requestId: "snap-sale-req-001",
      items: [
        {
          productId: sliceCake.id,
          qty: 2,
          expectedPriceMinor: 10000,
        },
      ],
      cashReceivedMinor: 20000,
    });

    const storedConversionBefore =
      await prisma.stockConversion.findUniqueOrThrow({
        where: { id: conversion.id },
        select: { ruleSnapshot: true },
      });

    // Rename unitName on both products
    await updateProduct(prisma, managerActor, {
      id: wholeCake.id,
      sku: wholeCake.sku,
      name: wholeCake.name,
      categoryId: wholeCake.categoryId,
      priceMinor: wholeCake.priceMinor,
      unitName: "full-cake",
    });
    await updateProduct(prisma, managerActor, {
      id: sliceCake.id,
      sku: sliceCake.sku,
      name: sliceCake.name,
      categoryId: sliceCake.categoryId,
      priceMinor: sliceCake.priceMinor,
      unitName: "piece",
    });

    const saleItemAfter = await prisma.saleItem.findFirstOrThrow({
      where: { saleId: receipt.saleId, productId: sliceCake.id },
    });
    expect(saleItemAfter.unitNameSnapshot).toBe("slice");

    const storedConversionAfter =
      await prisma.stockConversion.findUniqueOrThrow({
        where: { id: conversion.id },
        select: { ruleSnapshot: true },
      });
    expect(storedConversionAfter.ruleSnapshot).toEqual(
      storedConversionBefore.ruleSnapshot,
    );

    // Deactivate rule -> conversion blocked with CONFLICT
    await setConversionRuleActive(prisma, managerActor, {
      id: rule.id,
      active: false,
    });

    await expect(
      executeStockConversion(prisma, managerActor, {
        requestId: "deactivated-conv-req-001",
        ruleId: rule.id,
        sourceQty: 1,
        reason: "Should fail",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("forbids CASHIER from creating conversion rules or executing stock conversions", async () => {
    const { prisma } = dbHandle;

    const wholeCake = await createProduct(prisma, managerActor, {
      sku: "CAKE-RBAC-WHOLE",
      name: "Lemon Cake Whole",
      categoryId: cakeCategoryId,
      priceMinor: 75000,
      openingStock: 2,
      unitName: "whole",
    });

    const sliceCake = await createProduct(prisma, managerActor, {
      sku: "CAKE-RBAC-SLICE",
      name: "Lemon Cake Slice",
      categoryId: cakeCategoryId,
      priceMinor: 11000,
      openingStock: 0,
      unitName: "slice",
    });

    await expect(
      createConversionRule(prisma, cashierActor, {
        sourceProductId: wholeCake.id,
        targetProductId: sliceCake.id,
        outputQtyPerSource: 8,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const rule = await createConversionRule(prisma, managerActor, {
      sourceProductId: wholeCake.id,
      targetProductId: sliceCake.id,
      outputQtyPerSource: 8,
    });

    await expect(
      executeStockConversion(prisma, cashierActor, {
        requestId: "rbac-conv-req-001",
        ruleId: rule.id,
        sourceQty: 1,
        reason: "Unauthorized conversion",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("uses per-SKU lowStockThreshold in both getDashboardSummary and listLowStockReorderProducts", async () => {
    const { prisma } = dbHandle;

    const lowSku = await createProduct(prisma, managerActor, {
      sku: "LOW-SKU-1",
      name: "Slice Low Stock",
      categoryId: cakeCategoryId,
      priceMinor: 12000,
      openingStock: 8,
      unitName: "slice",
      lowStockThreshold: 10,
    });

    const healthySku = await createProduct(prisma, managerActor, {
      sku: "OK-SKU-1",
      name: "Whole Healthy Stock",
      categoryId: cakeCategoryId,
      priceMinor: 80000,
      openingStock: 3,
      unitName: "whole",
      lowStockThreshold: 2,
    });

    const summary = await getDashboardSummary(prisma, managerActor);
    expect(summary.lowStockProductsCount).toBe(1);

    const reorderProducts = await listLowStockReorderProducts(
      prisma,
      managerActor,
    );
    expect(reorderProducts.map((p) => p.id)).toContain(lowSku.id);
    expect(reorderProducts.map((p) => p.id)).not.toContain(healthySku.id);
    expect(reorderProducts).toHaveLength(1);
  });
});
