import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import { adjustStock } from "@/modules/inventory/service";
import { createProduct } from "@/modules/products/service";
import {
  createPromotion,
  setBundleComponents,
} from "@/modules/promotions/service";
import {
  exportOutOfShiftRefundCsv,
  getOutOfShiftRefundReport,
  getSalesReport,
} from "@/modules/reports/service";
import { voidSale } from "@/modules/sales/queries";
import { checkoutSale } from "@/modules/sales/service";
import {
  closeShift,
  openShift,
  recordCashMovement,
} from "@/modules/shifts/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error(
    "TEST_DATABASE_URL is required for hardening integration tests.",
  );
}

describe("DDPos P1/P2 Hardening regressions", () => {
  let dbHandle: CliDbHandle;
  let cakesCategoryId: string;
  let snacksCategoryId: string;
  let cookiesCategoryId: string;
  let setsCategoryId: string;
  let partsCategoryId: string;
  let dbHandle2: CliDbHandle;
  let managerActor: AuthUser;
  let cashierActor: AuthUser;
  let cashierBActor: AuthUser;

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

    cakesCategoryId = await createCategoryFixture(prisma, "Cakes");
    snacksCategoryId = await createCategoryFixture(prisma, "Snacks");
    cookiesCategoryId = await createCategoryFixture(prisma, "Cookies");
    setsCategoryId = await createCategoryFixture(prisma, "Sets");
    partsCategoryId = await createCategoryFixture(prisma, "Parts");

    await prisma.storeSettings.create({
      data: {
        id: "default",
        storeName: "Daily Dolly Test",
        address: "Bangkok",
        contact: "02-000-0000",
        currency: "THB",
        timezone: "Asia/Bangkok",
        receiptFooter: "Thank you",
      },
    });

    const passwordHash = await hashPassword("HardeningPass123!");
    const manager = await prisma.user.create({
      data: { username: "mgr_hard", passwordHash, role: "MANAGER" },
    });
    const cashier = await prisma.user.create({
      data: { username: "csh_a", passwordHash, role: "CASHIER" },
    });
    const cashierB = await prisma.user.create({
      data: { username: "csh_b", passwordHash, role: "CASHIER" },
    });

    managerActor = { id: manager.id, username: manager.username, role: "MANAGER" };
    cashierActor = { id: cashier.id, username: cashier.username, role: "CASHIER" };
    cashierBActor = { id: cashierB.id, username: cashierB.username, role: "CASHIER" };
  });

  describe("P1-01 — Out-of-shift refund reconciliation", () => {
    it("reconciles out-of-shift manager void separately without altering Shift A or Cashier B shift", async () => {
      const { prisma } = dbHandle;
      const cake = await createProduct(prisma, managerActor, {
        sku: "CAKE-400",
        name: "Cake 400",
        categoryId: cakesCategoryId,
        priceMinor: 40000,
        openingStock: 10,
      });

      const shiftA = await openShift(prisma, cashierActor, {
        requestId: "p101-open-a",
        openingCashMinor: 50000,
      });
      const sale = await checkoutSale(prisma, cashierActor, {
        requestId: "p101-sale-a",
        items: [{ productId: cake.id, qty: 1, expectedPriceMinor: 40000 }],
        cashReceivedMinor: 50000,
      });
      const closedA = await closeShift(prisma, cashierActor, {
        shiftId: shiftA.id,
        closeRequestId: "p101-close-a",
        countedCashMinor: 90000,
      });

      // Cashier B has an active shift that MUST NOT be affected
      const shiftB = await openShift(prisma, cashierBActor, {
        requestId: "p101-open-b",
        openingCashMinor: 20000,
      });

      // Manager voids out-of-shift (no open shift for manager)
      await voidSale(prisma, managerActor, {
        saleId: sale.saleId,
        reason: "Damaged box",
        refundConfirmed: true,
      });

      // Shift A snapshot remains untouched
      const reloadedA = await prisma.shift.findUniqueOrThrow({
        where: { id: shiftA.id },
      });
      expect(reloadedA.expectedCashMinor).toBe(closedA.expectedCashMinor);
      expect(reloadedA.differenceMinor).toBe(0);

      // Cashier B shift has zero voided sales attached
      const shiftBVoids = await prisma.sale.count({
        where: { voidedInShiftId: shiftB.id },
      });
      expect(shiftBVoids).toBe(0);

      // Out-of-shift refund reconciliation shows ฿400 exactly once
      const recon = await getOutOfShiftRefundReport(prisma, managerActor, {});
      expect(recon.summary.count).toBe(1);
      expect(recon.summary.totalRefundMinor).toBe(40000);
      expect(recon.summary.managerReserveCount).toBe(1);
      expect(recon.summary.managerReserveMinor).toBe(40000);
      expect(recon.summary.legacyUnknownCount).toBe(0);
      expect(recon.items).toHaveLength(1);
      expect(recon.items[0]).toMatchObject({
        saleId: sale.saleId,
        invoiceNo: sale.invoiceNo,
        amountMinor: 40000,
        actorUsername: "mgr_hard",
        channel: "OUT_OF_SHIFT_MANAGER",
        reason: "Damaged box",
      });
    });

    it("excludes in-shift voids from out-of-shift reconciliation and marks legacy voids without audit metadata as LEGACY_UNKNOWN", async () => {
      const { prisma } = dbHandle;
      const item = await createProduct(prisma, managerActor, {
        sku: "ITEM-100",
        name: "Item 100",
        categoryId: snacksCategoryId,
        priceMinor: 10000,
        openingStock: 20,
      });

      // Sale 1: voided INSIDE Manager's own open shift
      const mgrShift = await openShift(prisma, managerActor, {
        requestId: "p101-mgr-open",
        openingCashMinor: 50000,
      });
      const sale1 = await checkoutSale(prisma, managerActor, {
        requestId: "p101-sale-inshift",
        items: [{ productId: item.id, qty: 1, expectedPriceMinor: 10000 }],
        cashReceivedMinor: 10000,
      });
      await voidSale(prisma, managerActor, {
        saleId: sale1.saleId,
        reason: "Wrong order",
        refundConfirmed: true,
      });
      const closedMgrShift = await closeShift(prisma, managerActor, {
        shiftId: mgrShift.id,
        closeRequestId: "p101-mgr-close",
        countedCashMinor: 50000,
      });
      expect(closedMgrShift.expectedCashMinor).toBe(50000);

      // Sale 2: voided out-of-shift but simulate legacy missing audit metadata
      const sale2 = await checkoutSale(prisma, managerActor, {
        requestId: "p101-sale-legacy",
        items: [{ productId: item.id, qty: 2, expectedPriceMinor: 10000 }],
        cashReceivedMinor: 20000,
      });
      await voidSale(prisma, managerActor, {
        saleId: sale2.saleId,
        reason: "Legacy refund",
        refundConfirmed: true,
      });
      await prisma.auditLog.deleteMany({
        where: { action: "SALE_VOIDED", entityId: sale2.saleId },
      });

      const recon = await getOutOfShiftRefundReport(prisma, managerActor, {});
      expect(recon.summary.count).toBe(1);
      expect(recon.summary.totalRefundMinor).toBe(20000);
      expect(recon.summary.managerReserveCount).toBe(0);
      expect(recon.summary.legacyUnknownCount).toBe(1);
      expect(recon.summary.legacyUnknownMinor).toBe(20000);
      expect(recon.items[0]?.channel).toBe("LEGACY_UNKNOWN");
    });

    it("separates refund-date Bangkok midnight boundary from sales-date report and sanitizes CSV export", async () => {
      const { prisma } = dbHandle;
      const item = await createProduct(prisma, managerActor, {
        sku: "B4G1-100",
        name: "Cookie",
        categoryId: cookiesCategoryId,
        priceMinor: 10000,
        openingStock: 20,
      });

      await createPromotion(prisma, managerActor, {
        name: "Buy 4 Get 1",
        type: "BUY_X_GET_Y",
        productId: item.id,
        buyQty: 4,
        freeQty: 1,
      });

      const sale = await checkoutSale(prisma, managerActor, {
        requestId: "p101-discounted-void",
        items: [{ productId: item.id, qty: 5, expectedPriceMinor: 10000 }],
        expectedDiscountMinor: 10000,
        cashReceivedMinor: 40000,
      });

      await voidSale(prisma, managerActor, {
        saleId: sale.saleId,
        reason: "=SUM(1,2) damaged",
        refundConfirmed: true,
      });

      // Set sale date on 2026-12-19 (Bangkok) and refund date exactly at 2026-12-20 00:00:00 Bangkok (2026-12-19T17:00:00Z)
      await prisma.sale.update({
        where: { id: sale.saleId },
        data: {
          createdAt: new Date("2026-12-19T10:00:00.000Z"),
          voidedAt: new Date("2026-12-19T17:00:00.000Z"),
          refundConfirmedAt: new Date("2026-12-19T17:00:00.000Z"),
        },
      });

      // Sales-date report on 2026-12-20 has NO sales
      const salesDec20 = await getSalesReport(prisma, managerActor, {
        fromDate: "2026-12-20",
        toDate: "2026-12-20",
      });
      expect(salesDec20.summary.voidedCount).toBe(0);

      // Refund-date report on 2026-12-20 has the ฿400 net paid refund!
      const reconDec20 = await getOutOfShiftRefundReport(prisma, managerActor, {
        fromDate: "2026-12-20",
        toDate: "2026-12-20",
      });
      expect(reconDec20.summary.count).toBe(1);
      expect(reconDec20.summary.totalRefundMinor).toBe(40000);
      expect(reconDec20.byDay).toEqual([
        { date: "2026-12-20", count: 1, totalRefundMinor: 40000 },
      ]);

      // RBAC: cashier is forbidden
      await expect(
        getOutOfShiftRefundReport(prisma, cashierActor, {}),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        exportOutOfShiftRefundCsv(prisma, cashierActor, {}),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // CSV export has UTF-8 BOM and neutralizes formula injection
      const exported = await exportOutOfShiftRefundCsv(prisma, managerActor, {
        fromDate: "2026-12-20",
        toDate: "2026-12-20",
      });
      expect(exported.rowCount).toBe(1);
      expect(exported.csv.startsWith("\uFEFF")).toBe(true);
      expect(exported.csv).toContain("'=SUM(1,2) damaged");
      expect(exported.csv).toContain("OUT_OF_SHIFT_MANAGER");
      expect(exported.csv).toContain("400.00");
    });
  });

  describe("P1-02 — Concurrency, bundle guards, and stock integrity", () => {
    it("blocks converting a product with stockQty > 0 into a virtual bundle until stock is adjusted to 0", async () => {
      const { prisma } = dbHandle;
      const candidate = await createProduct(prisma, managerActor, {
        sku: "PHYS-BUNDLE",
        name: "Has Stock",
        categoryId: setsCategoryId,
        priceMinor: 25000,
        openingStock: 5,
      });
      const comp = await createProduct(prisma, managerActor, {
        sku: "COMP-1",
        name: "Component 1",
        categoryId: partsCategoryId,
        priceMinor: 10000,
        openingStock: 10,
      });

      await expect(
        setBundleComponents(prisma, managerActor, {
          bundleProductId: candidate.id,
          components: [{ componentProductId: comp.id, qty: 2 }],
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      // Verify it stayed non-bundle with intact stockQty
      const stillPhysical = await prisma.product.findUniqueOrThrow({
        where: { id: candidate.id },
      });
      expect(stillPhysical.isBundle).toBe(false);
      expect(stillPhysical.stockQty).toBe(5);

      // After adjusting stock to 0, conversion succeeds
      await adjustStock(prisma, managerActor, {
        productId: candidate.id,
        delta: -5,
        reason: "Cleared before converting to virtual bundle",
      });
      const converted = await setBundleComponents(prisma, managerActor, {
        bundleProductId: candidate.id,
        components: [{ componentProductId: comp.id, qty: 2 }],
      });
      expect(converted.components).toHaveLength(1);
    });

    it("restores stock from historical bundleComponentsSnapshot even after bundle config changes", async () => {
      const { prisma } = dbHandle;
      const compA = await createProduct(prisma, managerActor, {
        sku: "CA",
        name: "Comp A",
        categoryId: partsCategoryId,
        priceMinor: 10000,
        openingStock: 10,
      });
      const compB = await createProduct(prisma, managerActor, {
        sku: "CB",
        name: "Comp B",
        categoryId: partsCategoryId,
        priceMinor: 10000,
        openingStock: 10,
      });
      const bundle = await createProduct(prisma, managerActor, {
        sku: "BNDL-HIST",
        name: "Bundle Hist",
        categoryId: setsCategoryId,
        priceMinor: 18000,
        openingStock: 0,
      });

      await setBundleComponents(prisma, managerActor, {
        bundleProductId: bundle.id,
        components: [{ componentProductId: compA.id, qty: 2 }],
      });

      const sale = await checkoutSale(prisma, managerActor, {
        requestId: "p102-hist-bundle-sale",
        items: [{ productId: bundle.id, qty: 1, expectedPriceMinor: 18000 }],
        cashReceivedMinor: 20000,
      });

      // Reconfigure bundle to use compB instead of compA
      await setBundleComponents(prisma, managerActor, {
        bundleProductId: bundle.id,
        components: [{ componentProductId: compB.id, qty: 3 }],
      });

      // Void original sale -> MUST restore compA (+2), NOT compB
      await voidSale(prisma, managerActor, {
        saleId: sale.saleId,
        reason: "Changed mind",
        refundConfirmed: true,
      });

      const afterA = await prisma.product.findUniqueOrThrow({ where: { id: compA.id } });
      const afterB = await prisma.product.findUniqueOrThrow({ where: { id: compB.id } });
      expect(afterA.stockQty).toBe(10);
      expect(afterB.stockQty).toBe(10);
    });

    it("handles concurrent voidSale vs closeShift cleanly across two independent DB connections", async () => {
      const { prisma } = dbHandle;
      const item = await createProduct(prisma, managerActor, {
        sku: "VC-1",
        name: "VoidRace",
        categoryId: cakesCategoryId,
        priceMinor: 15000,
        openingStock: 5,
      });

      const shift = await openShift(prisma, managerActor, {
        requestId: "p102-vc-open",
        openingCashMinor: 50000,
      });
      const sale = await checkoutSale(prisma, managerActor, {
        requestId: "p102-vc-sale",
        items: [{ productId: item.id, qty: 1, expectedPriceMinor: 15000 }],
        cashReceivedMinor: 15000,
      });

      const [voidRes, closeRes] = await Promise.allSettled([
        voidSale(dbHandle.prisma, managerActor, {
          saleId: sale.saleId,
          reason: "Concurrent void",
          refundConfirmed: true,
        }),
        closeShift(dbHandle2.prisma, managerActor, {
          shiftId: shift.id,
          closeRequestId: "p102-vc-close",
          countedCashMinor: 65000,
        }),
      ]);

      expect(voidRes.status).toBe("fulfilled");
      expect(closeRes.status).toBe("fulfilled");

      const finalSale = await prisma.sale.findUniqueOrThrow({
        where: { id: sale.saleId },
      });
      const finalShift = await prisma.shift.findUniqueOrThrow({
        where: { id: shift.id },
      });

      if (finalSale.voidedInShiftId === shift.id) {
        // Void won before close: expected cash reflects refund (50000)
        expect(finalShift.expectedCashMinor).toBe(50000);
      } else {
        // Close won before void: void is OUT_OF_SHIFT_MANAGER and close snapshot keeps sale (65000)
        expect(finalSale.voidedInShiftId).toBeNull();
        expect(finalShift.expectedCashMinor).toBe(65000);
      }
    });

    it("deduplicates 5 simultaneous checkoutSale calls with identical requestId", async () => {
      const { prisma } = dbHandle;
      const item = await createProduct(prisma, managerActor, {
        sku: "IDEM-5",
        name: "Idempotent Item",
        categoryId: cakesCategoryId,
        priceMinor: 10000,
        openingStock: 10,
      });

      const results = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          checkoutSale(i % 2 === 0 ? dbHandle.prisma : dbHandle2.prisma, managerActor, {
            requestId: "p102-idem-same-key",
            items: [{ productId: item.id, qty: 2, expectedPriceMinor: 10000 }],
            cashReceivedMinor: 20000,
          }),
        ),
      );

      const uniqueSaleIds = new Set(results.map((r) => r.saleId));
      expect(uniqueSaleIds.size).toBe(1);
      expect(await prisma.sale.count()).toBe(1);
      expect(await prisma.payment.count()).toBe(1);
      expect(
        await prisma.inventoryMovement.count({ where: { reason: "SALE" } }),
      ).toBe(1);
      const after = await prisma.product.findUniqueOrThrow({ where: { id: item.id } });
      expect(after.stockQty).toBe(8);
    });

    it("prevents negative stock under bounded contention of 5 simultaneous bundle + component checkouts", async () => {
      const { prisma } = dbHandle;
      const comp = await createProduct(prisma, managerActor, {
        sku: "SHARED-COMP",
        name: "Shared Component",
        categoryId: partsCategoryId,
        priceMinor: 5000,
        openingStock: 5,
      });
      const bundle = await createProduct(prisma, managerActor, {
        sku: "SHARED-BNDL",
        name: "Shared Bundle",
        categoryId: setsCategoryId,
        priceMinor: 9000,
        openingStock: 0,
      });
      await setBundleComponents(prisma, managerActor, {
        bundleProductId: bundle.id,
        components: [{ componentProductId: comp.id, qty: 2 }],
      });

      const outcomes = await Promise.allSettled([
        checkoutSale(dbHandle.prisma, managerActor, {
          requestId: "p102-cnt-1",
          items: [{ productId: bundle.id, qty: 1, expectedPriceMinor: 9000 }],
          cashReceivedMinor: 9000,
        }),
        checkoutSale(dbHandle2.prisma, managerActor, {
          requestId: "p102-cnt-2",
          items: [{ productId: bundle.id, qty: 1, expectedPriceMinor: 9000 }],
          cashReceivedMinor: 9000,
        }),
        checkoutSale(dbHandle.prisma, managerActor, {
          requestId: "p102-cnt-3",
          items: [{ productId: comp.id, qty: 2, expectedPriceMinor: 5000 }],
          cashReceivedMinor: 10000,
        }),
        checkoutSale(dbHandle2.prisma, managerActor, {
          requestId: "p102-cnt-4",
          items: [{ productId: comp.id, qty: 2, expectedPriceMinor: 5000 }],
          cashReceivedMinor: 10000,
        }),
        checkoutSale(dbHandle.prisma, managerActor, {
          requestId: "p102-cnt-5",
          items: [{ productId: bundle.id, qty: 1, expectedPriceMinor: 9000 }],
          cashReceivedMinor: 9000,
        }),
      ]);

      const afterComp = await prisma.product.findUniqueOrThrow({ where: { id: comp.id } });
      expect(afterComp.stockQty).toBeGreaterThanOrEqual(0);

      const ledgerRows = await prisma.$queryRaw<Array<{ total: bigint | number }>>`
        SELECT COALESCE(SUM("delta"), 0)::bigint AS total
        FROM "InventoryMovement"
        WHERE "productId" = ${comp.id}
      `;
      expect(Number(ledgerRows[0]?.total ?? 0)).toBe(afterComp.stockQty);

      // Every failed checkout must be a known business conflict (OUT_OF_STOCK), never unhandled deadlock
      for (const outcome of outcomes) {
        if (outcome.status === "rejected") {
          expect(outcome.reason).toMatchObject({ code: "OUT_OF_STOCK" });
        }
      }
    });

    it("serializes concurrent setBundleComponents and checkoutSale cleanly", async () => {
      const { prisma } = dbHandle;
      const compA = await createProduct(prisma, managerActor, {
        sku: "SC-A",
        name: "SC A",
        categoryId: partsCategoryId,
        priceMinor: 5000,
        openingStock: 5,
      });
      const compB = await createProduct(prisma, managerActor, {
        sku: "SC-B",
        name: "SC B",
        categoryId: partsCategoryId,
        priceMinor: 5000,
        openingStock: 5,
      });
      const bundle = await createProduct(prisma, managerActor, {
        sku: "SC-BNDL",
        name: "SC Bundle",
        categoryId: setsCategoryId,
        priceMinor: 9000,
        openingStock: 0,
      });
      await setBundleComponents(prisma, managerActor, {
        bundleProductId: bundle.id,
        components: [{ componentProductId: compA.id, qty: 1 }],
      });

      const [saleRes, updateRes] = await Promise.allSettled([
        checkoutSale(dbHandle.prisma, managerActor, {
          requestId: "p102-sb-sale",
          items: [{ productId: bundle.id, qty: 1, expectedPriceMinor: 9000 }],
          cashReceivedMinor: 9000,
        }),
        setBundleComponents(dbHandle2.prisma, managerActor, {
          bundleProductId: bundle.id,
          components: [{ componentProductId: compB.id, qty: 1 }],
        }),
      ]);

      expect(saleRes.status).toBe("fulfilled");
      expect(updateRes.status).toBe("fulfilled");

      const afterA = await prisma.product.findUniqueOrThrow({ where: { id: compA.id } });
      const afterB = await prisma.product.findUniqueOrThrow({ where: { id: compB.id } });
      // Exactly one of compA or compB was decremented by 1
      expect(afterA.stockQty + afterB.stockQty).toBe(9);
    });
  });

  describe("P2-01 — Recovery SQL invariants verification", () => {
    it("passes recovery SQL checks for gross 500 / discount 100 / net 400 and legacy rows, and detects corruption", async () => {
      const { prisma } = dbHandle;
      const item = await createProduct(prisma, managerActor, {
        sku: "INV-100",
        name: "Invariant Cake",
        categoryId: cakesCategoryId,
        priceMinor: 10000,
        openingStock: 20,
      });
      await createPromotion(prisma, managerActor, {
        name: "Buy 4 Get 1",
        type: "BUY_X_GET_Y",
        productId: item.id,
        buyQty: 4,
        freeQty: 1,
      });

      // Discounted sale: gross 50000, discount 10000, net 40000
      const discountedSale = await checkoutSale(prisma, managerActor, {
        requestId: "p201-disc",
        items: [{ productId: item.id, qty: 5, expectedPriceMinor: 10000 }],
        expectedDiscountMinor: 10000,
        cashReceivedMinor: 50000,
      });

      // Legacy sale simulation (NULL grossTotalMinor and NULL netLineTotalMinor)
      const legacySale = await checkoutSale(prisma, managerActor, {
        requestId: "p201-legacy",
        items: [{ productId: item.id, qty: 1, expectedPriceMinor: 10000 }],
        expectedDiscountMinor: 0,
        cashReceivedMinor: 10000,
      });
      await prisma.$executeRaw`
        UPDATE "Sale" SET "grossTotalMinor" = NULL, "discountTotalMinor" = 0 WHERE "id" = ${legacySale.saleId}
      `;
      await prisma.$executeRaw`
        UPDATE "SaleItem" SET "netLineTotalMinor" = NULL, "discountMinor" = 0 WHERE "saleId" = ${legacySale.saleId}
      `;

      const checkSaleInvariants = async () =>
        prisma.$queryRaw<Array<{ id: string }>>`
          SELECT s."id"
          FROM "Sale" s
          LEFT JOIN (
            SELECT
              "saleId",
              COALESCE(SUM("lineTotalMinor"), 0)::bigint AS sum_gross,
              COALESCE(SUM("discountMinor"), 0)::bigint AS sum_discount,
              COALESCE(SUM(COALESCE("netLineTotalMinor", "lineTotalMinor")), 0)::bigint AS sum_net
            FROM "SaleItem"
            GROUP BY "saleId"
          ) si ON si."saleId" = s."id"
          WHERE COALESCE(s."grossTotalMinor", s."totalMinor") <> COALESCE(si.sum_gross, 0)
             OR s."discountTotalMinor" <> COALESCE(si.sum_discount, 0)
             OR s."totalMinor" <> COALESCE(si.sum_net, 0)
             OR s."totalMinor" <> (COALESCE(s."grossTotalMinor", s."totalMinor") - s."discountTotalMinor")
        `;

      // Valid fixtures pass with 0 mismatches
      expect(await checkSaleInvariants()).toEqual([]);

      // Corrupt discountedSale.totalMinor -> check MUST catch it
      await prisma.$executeRaw`
        UPDATE "Sale" SET "totalMinor" = 45000 WHERE "id" = ${discountedSale.saleId}
      `;
      const mismatches = await checkSaleInvariants();
      expect(mismatches).toEqual([{ id: discountedSale.saleId }]);
    });
  });

  // Reference check to keep unused import clean
  it("keeps recordCashMovement import healthy", async () => {
    const { prisma } = dbHandle;
    const shift = await openShift(prisma, cashierActor, {
      requestId: "p102-smoke-open",
      openingCashMinor: 10000,
    });
    const mv = await recordCashMovement(prisma, cashierActor, {
      shiftId: shift.id,
      requestId: "p102-smoke-mv",
      type: "CASH_IN",
      amountMinor: 5000,
      reason: "Change float",
    });
    expect(mv.amountMinor).toBe(5000);
  });
});
