import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import { createProduct } from "@/modules/products/service";
import { voidSale } from "@/modules/sales/queries";
import { checkoutSale } from "@/modules/sales/service";
import {
  closeShift,
  listShifts,
  openShift,
  recordCashMovement,
  recordShiftReconciliationNote,
} from "@/modules/shifts/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error("TEST_DATABASE_URL is required for shifts integration tests.");
}

describe("Cashier Shifts & Cash Drawer integration", () => {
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
  });

  it("enforces openShift idempotency and blocks concurrent 2-device open shifts with CONFLICT", async () => {
    const { prisma } = dbHandle;

    const first = await openShift(prisma, cashierActor, {
      requestId: "req-open-idem-001",
      openingCashMinor: 100000,
    });
    const replay = await openShift(prisma, cashierActor, {
      requestId: "req-open-idem-001",
      openingCashMinor: 100000,
    });

    expect(replay.id).toBe(first.id);
    expect(replay.status).toBe("OPEN");
    expect(replay.openingCashMinor).toBe(100000);
    expect(await prisma.shift.count()).toBe(1);

    // Close the first shift so we can test a concurrent 2-device race to open a new shift
    await closeShift(prisma, cashierActor, {
      shiftId: first.id,
      closeRequestId: "req-close-before-race-001",
      countedCashMinor: 100000,
    });

    const connA = createCliDb(TEST_DB_URL);
    const connB = createCliDb(TEST_DB_URL);
    try {
      const [resA, resB] = await Promise.allSettled([
        openShift(connA.prisma, cashierActor, {
          requestId: "req-open-race-A-001",
          openingCashMinor: 50000,
        }),
        openShift(connB.prisma, cashierActor, {
          requestId: "req-open-race-B-001",
          openingCashMinor: 60000,
        }),
      ]);

      const fulfilled = [resA, resB].filter((r) => r.status === "fulfilled");
      const rejected = [resA, resB].filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      if (rejected[0]?.status === "rejected") {
        expect(rejected[0].reason).toMatchObject({ code: "CONFLICT" });
      }

      const openCount = await prisma.shift.count({
        where: { cashierId: cashierActor.id, status: "OPEN" },
      });
      expect(openCount).toBe(1);
    } finally {
      await Promise.all([connA.close(), connB.close()]);
    }
  });

  it("blocks cashier checkout without an open shift and allows manager checkout without an open shift", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-SHF-GATE",
      name: "Pandan Cake",
      categoryId: cakeCategoryId,
      priceMinor: 15000,
      openingStock: 10,
    });

    await expect(
      checkoutSale(prisma, cashierActor, {
        requestId: "req-cashier-no-shift-001",
        items: [{ productId: product.id, qty: 1, expectedPriceMinor: 15000 }],
        cashReceivedMinor: 20000,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    expect(await prisma.sale.count()).toBe(0);

    // Manager can sell without an open shift -> sale.shiftId is null
    const managerSale = await checkoutSale(prisma, managerActor, {
      requestId: "req-mgr-no-shift-001",
      items: [{ productId: product.id, qty: 1, expectedPriceMinor: 15000 }],
      cashReceivedMinor: 20000,
    });

    const dbSale = await prisma.sale.findUniqueOrThrow({
      where: { id: managerSale.saleId },
    });
    expect(dbSale.shiftId).toBeNull();
  });

  it("calculates exact expected cash and drawer difference on close", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-SHF-CALC",
      name: "Butter Cake",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 10,
    });

    // Opening cash: 100000 (manager operates this shift drawer and handles the void refund)
    const shift = await openShift(prisma, managerActor, {
      requestId: "req-open-calc-001",
      openingCashMinor: 100000,
    });

    // Cash sales: 30000 (20000 + 10000)
    await checkoutSale(prisma, managerActor, {
      requestId: "req-sale-calc-001",
      items: [{ productId: product.id, qty: 2, expectedPriceMinor: 10000 }],
      cashReceivedMinor: 25000,
    });
    const refundableSale = await checkoutSale(prisma, managerActor, {
      requestId: "req-sale-calc-002",
      items: [{ productId: product.id, qty: 1, expectedPriceMinor: 10000 }],
      cashReceivedMinor: 10000,
    });

    // Confirmed cash refund in same shift (voiding actor's open drawer): -10000
    await voidSale(prisma, managerActor, {
      saleId: refundableSale.saleId,
      reason: "Customer changed mind",
      refundConfirmed: true,
    });

    // Cash in: +20000, Cash out: -5000
    await recordCashMovement(prisma, managerActor, {
      shiftId: shift.id,
      type: "CASH_IN",
      amountMinor: 20000,
      reason: "Change float top-up",
    });
    await recordCashMovement(prisma, managerActor, {
      shiftId: shift.id,
      type: "CASH_OUT",
      amountMinor: 5000,
      reason: "Paid delivery courier",
    });

    // Expected: 100000 + 30000 - 10000 + 20000 - 5000 = 135000
    // Counted: 134000 -> Difference: -1000
    const closed = await closeShift(prisma, managerActor, {
      shiftId: shift.id,
      closeRequestId: "req-close-calc-001",
      countedCashMinor: 134000,
      closeNote: "Short 10 THB",
    });

    expect(closed.status).toBe("CLOSED");
    expect(closed.expectedCashMinor).toBe(135000);
    expect(closed.countedCashMinor).toBe(134000);
    expect(closed.differenceMinor).toBe(-1000);

    const dbShift = await prisma.shift.findUniqueOrThrow({
      where: { id: shift.id },
    });
    expect(dbShift.expectedCashMinor).toBe(135000);
    expect(dbShift.countedCashMinor).toBe(134000);
    expect(dbShift.differenceMinor).toBe(-1000);
  });

  it("enforces closed shift immutability, concurrent double-close protection, and idempotent close replay", async () => {
    const { prisma } = dbHandle;

    const shift = await openShift(prisma, cashierActor, {
      requestId: "req-open-close-race-001",
      openingCashMinor: 100000,
    });

    const connA = createCliDb(TEST_DB_URL);
    const connB = createCliDb(TEST_DB_URL);
    let winningCloseRequestId = "";
    try {
      const [resA, resB] = await Promise.allSettled([
        closeShift(connA.prisma, cashierActor, {
          shiftId: shift.id,
          closeRequestId: "req-close-race-A-001",
          countedCashMinor: 100000,
        }),
        closeShift(connB.prisma, cashierActor, {
          shiftId: shift.id,
          closeRequestId: "req-close-race-B-001",
          countedCashMinor: 99000,
        }),
      ]);

      const fulfilled = [resA, resB].filter((r) => r.status === "fulfilled");
      const rejected = [resA, resB].filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      if (rejected[0]?.status === "rejected") {
        expect(rejected[0].reason).toMatchObject({ code: "CONFLICT" });
      }

      winningCloseRequestId =
        resA.status === "fulfilled"
          ? "req-close-race-A-001"
          : "req-close-race-B-001";
      const winnerSnapshot =
        resA.status === "fulfilled"
          ? resA.value
          : resB.status === "fulfilled"
            ? resB.value
            : null;
      expect(winnerSnapshot).not.toBeNull();

      // Replaying with winning closeRequestId returns closed snapshot idempotently
      const replay = await closeShift(prisma, cashierActor, {
        shiftId: shift.id,
        closeRequestId: winningCloseRequestId,
        countedCashMinor: winnerSnapshot!.countedCashMinor!,
      });
      expect(replay.id).toBe(shift.id);
      expect(replay.status).toBe("CLOSED");
      expect(replay.expectedCashMinor).toBe(winnerSnapshot!.expectedCashMinor);
      expect(replay.differenceMinor).toBe(winnerSnapshot!.differenceMinor);
    } finally {
      await Promise.all([connA.close(), connB.close()]);
    }

    // Cannot record cash movement on closed shift
    await expect(
      recordCashMovement(prisma, cashierActor, {
        shiftId: shift.id,
        type: "CASH_IN",
        amountMinor: 5000,
        reason: "Late movement",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("attributes cross-shift voids to the currently open shift without altering closed Shift A", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-SHF-XVOID",
      name: "Swiss Roll",
      categoryId: cakeCategoryId,
      priceMinor: 12000,
      openingStock: 10,
    });

    // Shift A opened, sale made, Shift A closed
    const shiftA = await openShift(prisma, cashierActor, {
      requestId: "req-open-shift-A-001",
      openingCashMinor: 50000,
    });
    const saleA = await checkoutSale(prisma, cashierActor, {
      requestId: "req-sale-shift-A-001",
      items: [{ productId: product.id, qty: 1, expectedPriceMinor: 12000 }],
      cashReceivedMinor: 15000,
    });
    const closedShiftA = await closeShift(prisma, cashierActor, {
      shiftId: shiftA.id,
      closeRequestId: "req-close-shift-A-001",
      countedCashMinor: 62000,
    });
    expect(closedShiftA.expectedCashMinor).toBe(62000);

    // Shift B opened for the voiding manager (explicit drawer paying the cash refund)
    const shiftB = await openShift(prisma, managerActor, {
      requestId: "req-open-shift-B-001",
      openingCashMinor: 40000,
    });

    // Manager voids Shift A's sale while Shift B (manager's drawer) is open
    await voidSale(prisma, managerActor, {
      saleId: saleA.saleId,
      reason: "Next-shift customer refund",
      refundConfirmed: true,
    });

    // Shift A persisted snapshot is UNCHANGED
    const reloadedShiftA = await prisma.shift.findUniqueOrThrow({
      where: { id: shiftA.id },
    });
    expect(reloadedShiftA.expectedCashMinor).toBe(62000);

    // Voided sale points to Shift B
    const reloadedSaleA = await prisma.sale.findUniqueOrThrow({
      where: { id: saleA.saleId },
    });
    expect(reloadedSaleA.voidedInShiftId).toBe(shiftB.id);

    // Shift B deducts the confirmed cash refund
    const { activeShift: currentShiftB } = await listShifts(
      prisma,
      managerActor,
    );
    expect(currentShiftB?.id).toBe(shiftB.id);
    expect(currentShiftB?.confirmedCashRefundsMinor).toBe(12000);
    expect(currentShiftB?.expectedCashMinor).toBe(28000);
  });

  it("reconciles an Asia/Bangkok midnight-spanning shift cleanly in the same shift", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-SHF-MID",
      name: "Midnight Cake",
      categoryId: cakeCategoryId,
      priceMinor: 25000,
      openingStock: 5,
    });

    const shift = await openShift(prisma, cashierActor, {
      requestId: "req-open-midnight-001",
      openingCashMinor: 100000,
    });

    // Backdate shift openedAt to 2026-12-19T16:30:00Z (23:30 Asia/Bangkok)
    await prisma.shift.update({
      where: { id: shift.id },
      data: { openedAt: new Date("2026-12-19T16:30:00.000Z") },
    });

    const sale = await checkoutSale(prisma, cashierActor, {
      requestId: "req-sale-midnight-001",
      items: [{ productId: product.id, qty: 1, expectedPriceMinor: 25000 }],
      cashReceivedMinor: 30000,
    });

    // Set sale createdAt to 2026-12-19T17:15:00Z (00:15 next day Asia/Bangkok)
    await prisma.sale.update({
      where: { id: sale.saleId },
      data: { createdAt: new Date("2026-12-19T17:15:00.000Z") },
    });

    const closed = await closeShift(prisma, cashierActor, {
      shiftId: shift.id,
      closeRequestId: "req-close-midnight-001",
      countedCashMinor: 125000,
    });

    expect(closed.expectedCashMinor).toBe(125000);
    expect(closed.differenceMinor).toBe(0);
  });

  it("allows only managers to add SHIFT_RECONCILIATION_NOTE without altering closed amounts", async () => {
    const { prisma } = dbHandle;

    const shift = await openShift(prisma, cashierActor, {
      requestId: "req-open-note-001",
      openingCashMinor: 80000,
    });

    await closeShift(prisma, cashierActor, {
      shiftId: shift.id,
      closeRequestId: "req-close-note-001",
      countedCashMinor: 79000,
    });

    await expect(
      recordShiftReconciliationNote(prisma, cashierActor, {
        shiftId: shift.id,
        note: "Cashier unauthorized note",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await recordShiftReconciliationNote(prisma, managerActor, {
      shiftId: shift.id,
      note: "Verified 10 THB shortage with supervisor.",
    });

    const reloaded = await prisma.shift.findUniqueOrThrow({
      where: { id: shift.id },
    });
    expect(reloaded.expectedCashMinor).toBe(80000);
    expect(reloaded.countedCashMinor).toBe(79000);
    expect(reloaded.differenceMinor).toBe(-1000);

    const logs = await prisma.auditLog.findMany({
      where: {
        action: "SHIFT_RECONCILIATION_NOTE",
        entityId: shift.id,
      },
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.actorId).toBe(managerActor.id);
  });
});
