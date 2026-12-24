import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import { createConversionRule } from "@/modules/inventory/conversion";
import { adjustStock } from "@/modules/inventory/service";
import {
  createProduct,
  listActiveProductsForPos,
  lookupActiveProductBySku,
  setProductActive,
} from "@/modules/products/service";
import {
  createPromotion,
  setBundleComponents,
} from "@/modules/promotions/service";
import { exportSalesCsv, getSalesReport } from "@/modules/reports/service";
import { voidSale } from "@/modules/sales/queries";
import { checkoutSale } from "@/modules/sales/service";
import {
  closeShift,
  listShifts,
  openShift,
  recordCashMovement,
} from "@/modules/shifts/service";
import { createStockReceiptDraft } from "@/modules/suppliers/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error(
    "TEST_DATABASE_URL is required for stabilization integration tests.",
  );
}

describe("DDPos Stabilization & Correctness regressions (P0/P1)", () => {
  let dbHandle: CliDbHandle;
  let cakeCategoryId: string;
  let classicCategoryId: string;
  let bundleCategoryId: string;
  let dbHandle2: CliDbHandle;
  let managerActor: AuthUser;
  let cashierActor: AuthUser;

  beforeAll(() => {
    dbHandle = createCliDb(TEST_DB_URL);
    dbHandle2 = createCliDb(TEST_DB_URL);
  });

  afterAll(async () => {
    await dbHandle.close();
    await dbHandle2.close();
  });

  beforeEach(async () => {
    const { prisma } = dbHandle;
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "Ingredient",
        "SaleDiscount",
        "BundleComponent",
        "Promotion",
        "StockConversion",
        "ConversionRule",
        "StockReceiptItem",
        "StockReceipt",
        "Supplier",
        "CashMovement",
        "Shift",
        "AuditLog",
        "Payment",
        "SaleItem",
        "InventoryMovement",
        "Sale",
        "Session",
        "Product",
        "Category",
        "StoreSettings",
        "User"
      RESTART IDENTITY CASCADE
    `);

    cakeCategoryId = await createCategoryFixture(prisma, "Cake");
    classicCategoryId = await createCategoryFixture(prisma, "Classic");
    bundleCategoryId = await createCategoryFixture(prisma, "Bundle");

    await prisma.storeSettings.create({
      data: {
        id: "default",
        storeName: "Marvelle Cake",
        address: "Bangkok",
        contact: "02-000-0000",
        currency: "THB",
        timezone: "Asia/Bangkok",
        receiptFooter: "Thank you for shopping at Marvelle Cake",
      },
    });

    const mgr = await prisma.user.create({
      data: {
        username: "stab_manager",
        passwordHash: await hashPassword("ManagerPass123!"),
        role: "MANAGER",
        active: true,
      },
    });
    managerActor = { id: mgr.id, username: mgr.username, role: mgr.role };

    const csh = await prisma.user.create({
      data: {
        username: "stab_cashier",
        passwordHash: await hashPassword("CashierPass123!"),
        role: "CASHIER",
        active: true,
      },
    });
    cashierActor = { id: csh.id, username: csh.username, role: csh.role };
  });

  // ---------------------------------------------------------------------------
  // P0 — Shift Concurrency & Cash Integrity
  // ---------------------------------------------------------------------------
  describe("P0 — Shift concurrency and cash integrity", () => {
    it("binds closeRequestId replay to actor, shiftId, and canonical payload without duplicate audit logs", async () => {
      const { prisma } = dbHandle;
      const shift = await openShift(prisma, cashierActor, {
        requestId: "stab-open-close-replay-1",
        openingCashMinor: 50000,
      });

      const closed = await closeShift(prisma, cashierActor, {
        shiftId: shift.id,
        closeRequestId: "stab-close-req-001",
        countedCashMinor: 50000,
        closeNote: "Even drawer",
      });
      expect(closed.status).toBe("CLOSED");

      // Exact same replay succeeds without duplicate SHIFT_CLOSED audit
      const replay = await closeShift(prisma, cashierActor, {
        shiftId: shift.id,
        closeRequestId: "stab-close-req-001",
        countedCashMinor: 50000,
        closeNote: "Even drawer",
      });
      expect(replay.id).toBe(shift.id);

      const closeAudits = await prisma.auditLog.count({
        where: { action: "SHIFT_CLOSED", entityId: shift.id },
      });
      expect(closeAudits).toBe(1);

      // Reusing closeRequestId with different countedCashMinor -> CONFLICT
      await expect(
        closeShift(prisma, cashierActor, {
          shiftId: shift.id,
          closeRequestId: "stab-close-req-001",
          countedCashMinor: 49000,
          closeNote: "Even drawer",
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      // Reusing closeRequestId with different closeNote -> CONFLICT
      await expect(
        closeShift(prisma, cashierActor, {
          shiftId: shift.id,
          closeRequestId: "stab-close-req-001",
          countedCashMinor: 50000,
          closeNote: "Tampered note",
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      // Reusing closeRequestId with different shiftId -> CONFLICT
      const shift2 = await openShift(prisma, cashierActor, {
        requestId: "stab-open-close-replay-2",
        openingCashMinor: 10000,
      });
      await expect(
        closeShift(prisma, cashierActor, {
          shiftId: shift2.id,
          closeRequestId: "stab-close-req-001",
          countedCashMinor: 50000,
          closeNote: "Even drawer",
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    });

    it("supports idempotent CashMovement requestId and rejects mismatched payload reuse", async () => {
      const { prisma } = dbHandle;
      const shift = await openShift(prisma, cashierActor, {
        requestId: "stab-open-cm-idem",
        openingCashMinor: 50000,
      });

      const m1 = await recordCashMovement(prisma, cashierActor, {
        shiftId: shift.id,
        requestId: "stab-cm-req-001",
        type: "CASH_IN",
        amountMinor: 10000,
        reason: "Coins float",
      });

      const m2 = await recordCashMovement(prisma, cashierActor, {
        shiftId: shift.id,
        requestId: "stab-cm-req-001",
        type: "CASH_IN",
        amountMinor: 10000,
        reason: "Coins float",
      });
      expect(m2.id).toBe(m1.id);

      const moveCount = await prisma.cashMovement.count({
        where: { shiftId: shift.id },
      });
      expect(moveCount).toBe(1);

      const auditCount = await prisma.auditLog.count({
        where: { action: "SHIFT_CASH_MOVEMENT", entityId: shift.id },
      });
      expect(auditCount).toBe(1);

      // Reusing requestId with altered amount -> CONFLICT
      await expect(
        recordCashMovement(prisma, cashierActor, {
          shiftId: shift.id,
          requestId: "stab-cm-req-001",
          type: "CASH_IN",
          amountMinor: 99999,
          reason: "Coins float",
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    });

    it("serializes concurrent checkoutSale and closeShift so no sale attaches to a closed shift missing from its snapshot", async () => {
      const product = await createProduct(dbHandle.prisma, managerActor, {
        sku: "STAB-RACE-1",
        name: "Race Cake",
        categoryId: cakeCategoryId,
        priceMinor: 15000,
        openingStock: 10,
      });

      const shift = await openShift(dbHandle.prisma, cashierActor, {
        requestId: "stab-open-race-co",
        openingCashMinor: 50000,
      });

      const [checkoutRes, closeRes] = await Promise.allSettled([
        checkoutSale(dbHandle.prisma, cashierActor, {
          requestId: "stab-sale-race-1",
          items: [{ productId: product.id, qty: 1, expectedPriceMinor: 15000 }],
          cashReceivedMinor: 20000,
        }),
        closeShift(dbHandle2.prisma, managerActor, {
          shiftId: shift.id,
          closeRequestId: "stab-close-race-1",
          countedCashMinor: 50000,
        }),
      ]);

      expect(closeRes.status).toBe("fulfilled");
      const closedShift = await dbHandle.prisma.shift.findUniqueOrThrow({
        where: { id: shift.id },
      });

      if (checkoutRes.status === "fulfilled") {
        // Checkout won first -> closing snapshot MUST include the 15000 sale
        expect(closedShift.expectedCashMinor).toBe(65000);
      } else {
        // Close won first -> checkout rejected, zero Sale/Payment/Movement attached
        expect(checkoutRes.reason).toMatchObject({ code: "CONFLICT" });
        expect(closedShift.expectedCashMinor).toBe(50000);
        expect(
          await dbHandle.prisma.sale.count({ where: { shiftId: shift.id } }),
        ).toBe(0);
      }
    });

    it("serializes concurrent recordCashMovement and closeShift cleanly", async () => {
      const shift = await openShift(dbHandle.prisma, cashierActor, {
        requestId: "stab-open-race-cm",
        openingCashMinor: 50000,
      });

      const [moveRes, closeRes] = await Promise.allSettled([
        recordCashMovement(dbHandle.prisma, cashierActor, {
          shiftId: shift.id,
          requestId: "stab-cm-race-1",
          type: "CASH_IN",
          amountMinor: 20000,
          reason: "Mid-race float",
        }),
        closeShift(dbHandle2.prisma, managerActor, {
          shiftId: shift.id,
          closeRequestId: "stab-close-race-cm",
          countedCashMinor: 50000,
        }),
      ]);

      expect(closeRes.status).toBe("fulfilled");
      const closedShift = await dbHandle.prisma.shift.findUniqueOrThrow({
        where: { id: shift.id },
      });

      if (moveRes.status === "fulfilled") {
        expect(closedShift.expectedCashMinor).toBe(70000);
      } else {
        expect(moveRes.reason).toMatchObject({ code: "CONFLICT" });
        expect(closedShift.expectedCashMinor).toBe(50000);
        expect(
          await dbHandle.prisma.cashMovement.count({
            where: { shiftId: shift.id },
          }),
        ).toBe(0);
      }
    });
  });

  // ---------------------------------------------------------------------------
  // P0 — Reports: Net Revenue & Asia/Bangkok Date Correctness
  // ---------------------------------------------------------------------------
  describe("P0 — Reports net revenue and Bangkok date correctness", () => {
    it("uses netLineTotalMinor (fallback lineTotalMinor) for byProduct/byCategory and exposes gross/discount/net summary", async () => {
      const { prisma } = dbHandle;
      const cake = await createProduct(prisma, managerActor, {
        sku: "STAB-B4G1",
        name: "Promo Cake",
        categoryId: cakeCategoryId,
        priceMinor: 10000,
        openingStock: 20,
      });
      const legacy = await createProduct(prisma, managerActor, {
        sku: "STAB-LEG",
        name: "Legacy Cake",
        categoryId: classicCategoryId,
        priceMinor: 5000,
        openingStock: 10,
      });

      await createPromotion(prisma, managerActor, {
        name: "Buy 4 Get 1",
        type: "BUY_X_GET_Y",
        productId: cake.id,
        buyQty: 4,
        freeQty: 1,
      });

      await openShift(prisma, cashierActor, {
        requestId: "stab-open-rpt-net",
        openingCashMinor: 10000,
      });

      // 5 * 100 = gross 50000, discount 10000, net 40000
      await checkoutSale(prisma, cashierActor, {
        requestId: "stab-sale-rpt-b4g1",
        items: [{ productId: cake.id, qty: 5, expectedPriceMinor: 10000 }],
        cashReceivedMinor: 50000,
        expectedDiscountMinor: 10000,
      });

      // Historical sale where SaleItem.netLineTotalMinor is NULL -> fallback to lineTotalMinor (5000)
      const histSale = await checkoutSale(prisma, cashierActor, {
        requestId: "stab-sale-rpt-hist",
        items: [{ productId: legacy.id, qty: 1, expectedPriceMinor: 5000 }],
        cashReceivedMinor: 5000,
      });
      await prisma.saleItem.updateMany({
        where: { saleId: histSale.saleId },
        data: { netLineTotalMinor: null },
      });

      const report = await getSalesReport(prisma, managerActor, {});
      expect(report.summary.completedGrossMinor).toBe(55000);
      expect(report.summary.completedDiscountMinor).toBe(10000);
      expect(report.summary.netSalesMinor).toBe(45000);

      const cakeProductRow = report.byProduct.find((r) => r.sku === "STAB-B4G1");
      expect(cakeProductRow?.revenueMinor).toBe(40000);
      const legacyProductRow = report.byProduct.find(
        (r) => r.sku === "STAB-LEG",
      );
      expect(legacyProductRow?.revenueMinor).toBe(5000);

      const cakeCategoryRow = report.byCategory.find(
        (r) => r.category === "Cake",
      );
      expect(cakeCategoryRow?.revenueMinor).toBe(40000);
      const classicCategoryRow = report.byCategory.find(
        (r) => r.category === "Classic",
      );
      expect(classicCategoryRow?.revenueMinor).toBe(5000);

      // CSV reflects net total (400.00 for B4G1 sale)
      const csvExport = await exportSalesCsv(prisma, managerActor, {});
      expect(csvExport.csv).toContain(",400.00,");
    });

    it("groups byDay accurately in Asia/Bangkok for UTC timestamp without time zone columns", async () => {
      const { prisma } = dbHandle;
      const product = await createProduct(prisma, managerActor, {
        sku: "STAB-TZ",
        name: "TZ Cake",
        categoryId: cakeCategoryId,
        priceMinor: 10000,
        openingStock: 10,
      });

      await openShift(prisma, cashierActor, {
        requestId: "stab-open-rpt-tz",
        openingCashMinor: 10000,
      });

      const s1 = await checkoutSale(prisma, cashierActor, {
        requestId: "stab-sale-tz-1",
        items: [{ productId: product.id, qty: 1, expectedPriceMinor: 10000 }],
        cashReceivedMinor: 10000,
      });
      const s2 = await checkoutSale(prisma, cashierActor, {
        requestId: "stab-sale-tz-2",
        items: [{ productId: product.id, qty: 2, expectedPriceMinor: 10000 }],
        cashReceivedMinor: 20000,
      });

      // 2026-12-19T16:59:59Z === 2026-12-19 23:59:59 Asia/Bangkok
      await prisma.sale.update({
        where: { id: s1.saleId },
        data: { createdAt: new Date("2026-12-19T16:59:59.000Z") },
      });
      // 2026-12-19T17:00:00Z === 2026-12-20 00:00:00 Asia/Bangkok
      await prisma.sale.update({
        where: { id: s2.saleId },
        data: { createdAt: new Date("2026-12-19T17:00:00.000Z") },
      });

      const report = await getSalesReport(prisma, managerActor, {
        fromDate: "2026-12-19",
        toDate: "2026-12-20",
      });

      const day19 = report.byDay.find((d) => d.date === "2026-12-19");
      const day20 = report.byDay.find((d) => d.date === "2026-12-20");

      expect(day19?.completedMinor).toBe(10000);
      expect(day20?.completedMinor).toBe(20000);
    });
  });

  // ---------------------------------------------------------------------------
  // P1 — Void/Refund Reconciliation
  // ---------------------------------------------------------------------------
  describe("P1 — Void/refund shift attribution", () => {
    it("does NOT guess the original cashier's open shift when a Manager voids without an open shift", async () => {
      const { prisma } = dbHandle;
      const product = await createProduct(prisma, managerActor, {
        sku: "STAB-VOID-1",
        name: "Void Cake",
        categoryId: cakeCategoryId,
        priceMinor: 40000,
        openingStock: 5,
      });

      // Cashier has Shift A open, sells 40000, closes Shift A
      const shiftA = await openShift(prisma, cashierActor, {
        requestId: "stab-void-shift-a",
        openingCashMinor: 10000,
      });
      const saleA = await checkoutSale(prisma, cashierActor, {
        requestId: "stab-void-sale-a",
        items: [{ productId: product.id, qty: 1, expectedPriceMinor: 40000 }],
        cashReceivedMinor: 40000,
      });
      await closeShift(prisma, cashierActor, {
        shiftId: shiftA.id,
        closeRequestId: "stab-void-close-a",
        countedCashMinor: 50000,
      });

      // Cashier opens Shift B; Manager has NO open shift and voids saleA
      const shiftB = await openShift(prisma, cashierActor, {
        requestId: "stab-void-shift-b",
        openingCashMinor: 50000,
      });
      await voidSale(prisma, managerActor, {
        saleId: saleA.saleId,
        reason: "Out-of-shift manager cash refund",
        refundConfirmed: true,
      });

      const reloadedSale = await prisma.sale.findUniqueOrThrow({
        where: { id: saleA.saleId },
      });
      expect(reloadedSale.voidedInShiftId).toBeNull();

      // Cashier's Shift B MUST NOT have been charged
      const { activeShift: cashierShiftB } = await listShifts(
        prisma,
        cashierActor,
      );
      expect(cashierShiftB?.id).toBe(shiftB.id);
      expect(cashierShiftB?.confirmedCashRefundsMinor).toBe(0);
      expect(cashierShiftB?.expectedCashMinor).toBe(50000);

      // Audit log clearly records OUT_OF_SHIFT_MANAGER refund channel
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: "SALE_VOIDED", entityId: saleA.saleId },
      });
      expect(audit.metadata).toMatchObject({
        voidedInShiftId: null,
        refundChannel: "OUT_OF_SHIFT_MANAGER",
      });
    });
  });

  // ---------------------------------------------------------------------------
  // P1 — Bundle Availability & Invariants
  // ---------------------------------------------------------------------------
  describe("P1 — Bundle availability and invariants", () => {
    it("computes effective POS availability for virtual bundles and blocks inactive components", async () => {
      const { prisma } = dbHandle;
      const compA = await createProduct(prisma, managerActor, {
        sku: "STAB-CMP-A",
        name: "Component A",
        categoryId: cakeCategoryId,
        priceMinor: 10000,
        openingStock: 10,
      });
      const compB = await createProduct(prisma, managerActor, {
        sku: "STAB-CMP-B",
        name: "Component B",
        categoryId: cakeCategoryId,
        priceMinor: 10000,
        openingStock: 9,
      });
      // Virtual bundle has stockQty = 0 in DB
      const bundle = await createProduct(prisma, managerActor, {
        sku: "STAB-BND-1",
        name: "Gift Box",
        categoryId: bundleCategoryId,
        priceMinor: 40000,
        openingStock: 0,
      });
      await setBundleComponents(prisma, managerActor, {
        bundleProductId: bundle.id,
        components: [
          { componentProductId: compA.id, qty: 2 },
          { componentProductId: compB.id, qty: 3 },
        ],
      });

      // min(floor(10/2), floor(9/3)) = min(5, 3) = 3
      const posProducts = await listActiveProductsForPos(prisma, cashierActor);
      const posBundle = posProducts.find((p) => p.id === bundle.id);
      expect(posBundle?.isBundle).toBe(true);
      expect(posBundle?.stockQty).toBe(3);

      const lookedUp = await lookupActiveProductBySku(prisma, cashierActor, {
        sku: "STAB-BND-1",
      });
      expect(lookedUp.stockQty).toBe(3);

      // Deactivating a component makes bundle unavailable in POS and blocks checkout
      await setProductActive(prisma, managerActor, {
        id: compB.id,
        active: false,
      });
      const posAfter = await listActiveProductsForPos(prisma, cashierActor);
      expect(posAfter.find((p) => p.id === bundle.id)?.stockQty).toBe(0);

      await expect(
        lookupActiveProductBySku(prisma, cashierActor, { sku: "STAB-BND-1" }),
      ).rejects.toMatchObject({ code: "OUT_OF_STOCK" });

      await openShift(prisma, cashierActor, {
        requestId: "stab-bnd-shift",
        openingCashMinor: 10000,
      });
      await expect(
        checkoutSale(prisma, cashierActor, {
          requestId: "stab-bnd-inactive-comp",
          items: [{ productId: bundle.id, qty: 1, expectedPriceMinor: 40000 }],
          cashReceivedMinor: 40000,
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    });

    it("prevents two-way nested bundles and rejects direct stock mutations on virtual bundle SKUs", async () => {
      const { prisma } = dbHandle;
      const comp = await createProduct(prisma, managerActor, {
        sku: "STAB-INV-C",
        name: "Base Cake",
        categoryId: cakeCategoryId,
        priceMinor: 10000,
        openingStock: 10,
      });
      const other = await createProduct(prisma, managerActor, {
        sku: "STAB-INV-O",
        name: "Other Cake",
        categoryId: cakeCategoryId,
        priceMinor: 10000,
        openingStock: 5,
      });
      const bundle = await createProduct(prisma, managerActor, {
        sku: "STAB-INV-B",
        name: "Virtual Bundle",
        categoryId: bundleCategoryId,
        priceMinor: 20000,
        openingStock: 0,
      });

      await setBundleComponents(prisma, managerActor, {
        bundleProductId: bundle.id,
        components: [{ componentProductId: comp.id, qty: 2 }],
      });

      // Cannot turn `comp` (already a component of `bundle`) into a bundle!
      await expect(
        setBundleComponents(prisma, managerActor, {
          bundleProductId: comp.id,
          components: [{ componentProductId: other.id, qty: 1 }],
        }),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

      // Cannot adjust, receive, or convert stock on a virtual bundle SKU
      await expect(
        adjustStock(prisma, managerActor, {
          productId: bundle.id,
          delta: 5,
          reason: "Should fail",
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      await expect(
        createStockReceiptDraft(prisma, managerActor, {
          requestId: "stab-rcpt-bnd",
          receiptNo: "GR-BND-001",
          items: [{ productId: bundle.id, qty: 2 }],
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      await expect(
        createConversionRule(prisma, managerActor, {
          sourceProductId: bundle.id,
          targetProductId: other.id,
          outputQtyPerSource: 2,
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    });

    it("handles bundle and component in the same cart sharing stock atomically", async () => {
      const { prisma } = dbHandle;
      const comp = await createProduct(prisma, managerActor, {
        sku: "STAB-SH-C",
        name: "Shared Cake",
        categoryId: cakeCategoryId,
        priceMinor: 10000,
        openingStock: 5,
      });
      const bundle = await createProduct(prisma, managerActor, {
        sku: "STAB-SH-B",
        name: "Box of 3",
        categoryId: bundleCategoryId,
        priceMinor: 28000,
        openingStock: 0,
      });
      await setBundleComponents(prisma, managerActor, {
        bundleProductId: bundle.id,
        components: [{ componentProductId: comp.id, qty: 3 }],
      });

      await openShift(prisma, cashierActor, {
        requestId: "stab-sh-shift",
        openingCashMinor: 10000,
      });

      // 1 bundle (3) + 3 individual = 6 > 5 -> OUT_OF_STOCK rollback
      await expect(
        checkoutSale(prisma, cashierActor, {
          requestId: "stab-sh-fail",
          items: [
            { productId: bundle.id, qty: 1, expectedPriceMinor: 28000 },
            { productId: comp.id, qty: 3, expectedPriceMinor: 10000 },
          ],
          cashReceivedMinor: 60000,
        }),
      ).rejects.toMatchObject({ code: "OUT_OF_STOCK" });

      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: comp.id } }))
          .stockQty,
      ).toBe(5);

      // 1 bundle (3) + 2 individual = 5 <= 5 -> succeeds, stock becomes 0
      const ok = await checkoutSale(prisma, cashierActor, {
        requestId: "stab-sh-ok",
        items: [
          { productId: bundle.id, qty: 1, expectedPriceMinor: 28000 },
          { productId: comp.id, qty: 2, expectedPriceMinor: 10000 },
        ],
        cashReceivedMinor: 50000,
      });
      expect(ok.totalMinor).toBe(48000);
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: comp.id } }))
          .stockQty,
      ).toBe(0);
      // Virtual bundle stock remains 0
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: bundle.id } }))
          .stockQty,
      ).toBe(0);
    });
  });
});
