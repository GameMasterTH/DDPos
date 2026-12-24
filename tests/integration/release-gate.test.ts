import "dotenv/config";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import { createProduct } from "@/modules/products/service";
import { setBundleComponents } from "@/modules/promotions/service";
import { exportSalesCsv } from "@/modules/reports/service";
import { checkoutSale } from "@/modules/sales/service";
import { openShift } from "@/modules/shifts/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error(
    "TEST_DATABASE_URL is required for release-gate integration tests.",
  );
}

describe("DDPos Final Release Gate v1.0 — A2 & A4", () => {
  let dbHandle: CliDbHandle;
  let cakesCategoryId: string;
  let partsCategoryId: string;
  let setsCategoryId: string;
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

    cakesCategoryId = await createCategoryFixture(prisma, "Cakes");
    partsCategoryId = await createCategoryFixture(prisma, "Parts");
    setsCategoryId = await createCategoryFixture(prisma, "Sets");

    await prisma.storeSettings.create({
      data: {
        id: "default",
        storeName: "Daily Dolly Gate Test",
        address: "Bangkok",
        contact: "02-000-0000",
        currency: "THB",
        timezone: "Asia/Bangkok",
        receiptFooter: "Thank you",
      },
    });

    const passwordHash = await hashPassword("GatePass123!");
    const manager = await prisma.user.create({
      data: { username: "mgr_gate", passwordHash, role: "MANAGER" },
    });
    const cashier = await prisma.user.create({
      data: { username: "csh_gate", passwordHash, role: "CASHIER" },
    });

    managerActor = { id: manager.id, username: manager.username, role: "MANAGER" };
    cashierActor = { id: cashier.id, username: cashier.username, role: "CASHIER" };
  });

  it("A2: controlled transaction barrier proves closeShift winning serializes checkoutSale cleanly", async () => {
    const { prisma } = dbHandle;
    const item = await createProduct(prisma, managerActor, {
      sku: "BARRIER-1",
      name: "Barrier Item",
      categoryId: cakesCategoryId,
      priceMinor: 10000,
      openingStock: 10,
    });

    const shift = await openShift(prisma, cashierActor, {
      requestId: "rg-barrier-open-1",
      openingCashMinor: 50000,
    });

    // Separate raw pg client acts as deterministic barrier holding Shift row lock while closing
    const barrierClient = new pg.Client({ connectionString: TEST_DB_URL });
    await barrierClient.connect();
    try {
      await barrierClient.query("BEGIN");
      await barrierClient.query(
        'SELECT "id" FROM "Shift" WHERE "id" = $1 FOR UPDATE',
        [shift.id],
      );

      // Start checkoutSale BEFORE close commits; it MUST block on Shift FOR UPDATE lock
      const checkoutPromise = checkoutSale(dbHandle2.prisma, cashierActor, {
        requestId: "rg-barrier-sale-1",
        items: [{ productId: item.id, qty: 1, expectedPriceMinor: 10000 }],
        cashReceivedMinor: 10000,
      });

      // Give checkout time to hit the Shift lock, then finalize close in the barrier tx
      await new Promise((r) => setTimeout(r, 150));
      await barrierClient.query(
        'UPDATE "Shift" SET "status" = \'CLOSED\', "closedAt" = NOW(), "closedById" = $2, "countedCashMinor" = 50000, "expectedCashMinor" = 50000, "differenceMinor" = 0 WHERE "id" = $1',
        [shift.id, cashierActor.id],
      );
      await barrierClient.query("COMMIT");

      // After close commits, cashier checkout MUST fail with CONFLICT (never attach to closed shift)
      await expect(checkoutPromise).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await prisma.sale.count({ where: { shiftId: shift.id } })).toBe(0);
    } finally {
      await barrierClient.end();
    }
  });

  it("A2: repeated bounded contention (10 concurrent bundle+component checkouts x 3 rounds) preserves stock ledger invariants", async () => {
    const { prisma } = dbHandle;
    const comp = await createProduct(prisma, managerActor, {
      sku: "CNT10-COMP",
      name: "Shared 10",
      categoryId: partsCategoryId,
      priceMinor: 5000,
      openingStock: 12,
    });
    const bundle = await createProduct(prisma, managerActor, {
      sku: "CNT10-BNDL",
      name: "Bundle 10",
      categoryId: setsCategoryId,
      priceMinor: 9000,
      openingStock: 0,
    });
    await setBundleComponents(prisma, managerActor, {
      bundleProductId: bundle.id,
      components: [{ componentProductId: comp.id, qty: 2 }],
    });

    let totalSuccess = 0;
    let totalOutOfStock = 0;
    let unexpectedErrors = 0;

    for (let round = 1; round <= 3; round += 1) {
      const outcomes = await Promise.allSettled(
        Array.from({ length: 10 }, (_, idx) => {
          const client = idx % 2 === 0 ? dbHandle.prisma : dbHandle2.prisma;
          const isBundle = idx % 2 === 0;
          return checkoutSale(client, managerActor, {
            requestId: `rg-cnt10-r${round}-i${idx}`,
            items: [
              {
                productId: isBundle ? bundle.id : comp.id,
                qty: 1,
                expectedPriceMinor: isBundle ? 9000 : 5000,
              },
            ],
            cashReceivedMinor: isBundle ? 9000 : 5000,
          });
        }),
      );

      for (const outcome of outcomes) {
        if (outcome.status === "fulfilled") {
          totalSuccess += 1;
        } else if (
          outcome.reason &&
          typeof outcome.reason === "object" &&
          (outcome.reason as { code?: string }).code === "OUT_OF_STOCK"
        ) {
          totalOutOfStock += 1;
        } else {
          unexpectedErrors += 1;
        }
      }

      const afterComp = await prisma.product.findUniqueOrThrow({
        where: { id: comp.id },
      });
      expect(afterComp.stockQty).toBeGreaterThanOrEqual(0);
      const ledger = await prisma.$queryRaw<Array<{ total: bigint | number }>>`
        SELECT COALESCE(SUM("delta"), 0)::bigint AS total
        FROM "InventoryMovement"
        WHERE "productId" = ${comp.id}
      `;
      expect(Number(ledger[0]?.total ?? 0)).toBe(afterComp.stockQty);
    }

    expect(unexpectedErrors).toBe(0);
    expect(totalSuccess).toBeGreaterThan(0);
    expect(totalSuccess + totalOutOfStock).toBe(30);
    console.info(
      `[A2-CONTENTION] rounds=3 clients=10 success=${totalSuccess} outOfStock=${totalOutOfStock} unexpectedErrors=${unexpectedErrors}`,
    );
  });

  it("A4: exportSalesCsv succeeds at exactly 5000 rows and rejects 5001 rows without silent truncation", async () => {
    const { prisma } = dbHandle;
    const baseTime = new Date("2026-12-20T05:00:00.000Z");

    await prisma.$executeRaw`
      INSERT INTO "Sale" (
        "id", "invoiceNo", "requestId", "requestFingerprint",
        "cashierId", "cashierNameSnapshot", "storeSnapshot",
        "status", "currency", "grossTotalMinor", "discountTotalMinor", "totalMinor", "createdAt"
      )
      SELECT
        'bulk-sale-' || g,
        'INV-BULK-' || g,
        'bulk-req-' || g,
        'bulk-fp-' || g,
        ${cashierActor.id},
        ${cashierActor.username},
        '{"storeName":"Test"}'::jsonb,
        'COMPLETED',
        'THB',
        10000,
        0,
        10000,
        ${baseTime}
      FROM generate_series(1, 5000) AS g
    `;

    // Boundary 5000: MUST succeed with all 5000 rows
    const ok5000 = await exportSalesCsv(prisma, managerActor, {
      fromDate: "2026-12-20",
      toDate: "2026-12-20",
    });
    expect(ok5000.rowCount).toBe(5000);

    // Boundary 5001: MUST reject with VALIDATION_ERROR (never silently truncate)
    await prisma.$executeRaw`
      INSERT INTO "Sale" (
        "id", "invoiceNo", "requestId", "requestFingerprint",
        "cashierId", "cashierNameSnapshot", "storeSnapshot",
        "status", "currency", "grossTotalMinor", "discountTotalMinor", "totalMinor", "createdAt"
      )
      VALUES (
        'bulk-sale-5001', 'INV-BULK-5001', 'bulk-req-5001', 'bulk-fp-5001',
        ${cashierActor.id}, ${cashierActor.username}, '{"storeName":"Test"}'::jsonb,
        'COMPLETED', 'THB', 10000, 0, 10000, ${baseTime}
      )
    `;

    await expect(
      exportSalesCsv(prisma, managerActor, {
        fromDate: "2026-12-20",
        toDate: "2026-12-20",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
