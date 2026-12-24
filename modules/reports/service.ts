import type { PrismaClient, ShiftStatus } from "@/generated/prisma/client";
import { DEFAULT_TIMEZONE, minorToBahtInput } from "@/lib/currency";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import { getBangkokDayRange } from "@/lib/time";
import {
  buildOutOfShiftRefundCsv,
  buildSalesCsv,
  CSV_SCHEMA_VERSION,
  type OutOfShiftRefundCsvRow,
  type SalesCsvRow,
} from "./csv";
import { readActivity, type Activity } from "./activity";
import { buildActivityCsv } from "./csv";
import { salesReportQuerySchema, type SalesReportQueryInput } from "./schema";

export type { OutOfShiftRefundCsvRow, SalesCsvRow };

export type OutOfShiftRefundChannel =
  | "OUT_OF_SHIFT_MANAGER"
  | "LEGACY_UNKNOWN";

export interface OutOfShiftRefundByDayRow {
  date: string;
  count: number;
  totalRefundMinor: number;
}

export interface OutOfShiftRefundItemDTO {
  saleId: string;
  invoiceNo: string;
  soldAt: string;
  soldInShiftId: string | null;
  refundedAt: string;
  actorUsername: string;
  channel: OutOfShiftRefundChannel;
  amountMinor: number;
  reason: string | null;
}

export interface OutOfShiftRefundReportDTO {
  schemaVersion: string;
  fromDate: string;
  toDate: string;
  timezone: string;
  limit: number;
  summary: {
    count: number;
    totalRefundMinor: number;
    managerReserveCount: number;
    managerReserveMinor: number;
    legacyUnknownCount: number;
    legacyUnknownMinor: number;
  };
  byDay: OutOfShiftRefundByDayRow[];
  items: OutOfShiftRefundItemDTO[];
}

export interface SalesReportSummaryDTO {
  completedGrossMinor: number;
  completedDiscountMinor: number;
  completedSalesMinor: number;
  completedCount: number;
  voidedSalesMinor: number;
  voidedCount: number;
  grossSalesMinor: number;
  netSalesMinor: number;
}

export interface SalesByDayRow {
  date: string;
  completedCount: number;
  completedMinor: number;
  voidedCount: number;
  voidedMinor: number;
}

export interface SalesByProductRow {
  productId: string;
  sku: string;
  name: string;
  qtySold: number;
  revenueMinor: number;
}

export interface SalesByCategoryRow {
  category: string;
  qtySold: number;
  revenueMinor: number;
}

export interface SalesByCashierRow {
  cashierId: string;
  cashierName: string;
  completedCount: number;
  completedMinor: number;
  voidedCount: number;
  voidedMinor: number;
}

export interface SalesByShiftRow {
  shiftId: string;
  cashierId: string;
  cashierName: string;
  status: ShiftStatus;
  openedAt: string;
  completedCount: number;
  completedMinor: number;
  voidedCount: number;
  voidedMinor: number;
}

export interface SalesReportDTO {
  activity: Activity;
  schemaVersion: string;
  fromDate: string;
  toDate: string;
  limit: number;
  summary: SalesReportSummaryDTO;
  byDay: SalesByDayRow[];
  byProduct: SalesByProductRow[];
  byCategory: SalesByCategoryRow[];
  byCashier: SalesByCashierRow[];
  byShift: SalesByShiftRow[];
}

const MAX_CSV_EXPORT_ROWS = 5000;

const bangkokDateTimeFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: DEFAULT_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function formatBangkokTimestamp(date: Date): string {
  return bangkokDateTimeFormatter.format(date);
}

function parseReportQuery(rawQuery?: SalesReportQueryInput): {
  fromDate: string;
  toDate: string;
  limit: number;
  startUtc: Date;
  endUtcExclusive: Date;
} {
  const parsed = salesReportQuerySchema.safeParse(rawQuery ?? {});
  if (!parsed.success) {
    const raw = parsed.error.flatten().fieldErrors;
    const fieldErrors: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (v && v.length > 0) fieldErrors[k] = v;
    }
    throw new AppError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid report query parameters.",
      Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined,
    );
  }

  const { fromDate, toDate, limit } = parsed.data;
  const startUtc = getBangkokDayRange(fromDate).startUtc;
  const endUtcExclusive = getBangkokDayRange(toDate).endUtcExclusive;

  return { fromDate, toDate, limit, startUtc, endUtcExclusive };
}

type RawCompletedSummaryRow = {
  completedCount: bigint | number;
  completedGrossMinor: bigint | number | null;
  completedDiscountMinor: bigint | number | null;
  completedSalesMinor: bigint | number | null;
};

type RawByDayRow = {
  date: string;
  completedCount: bigint | number;
  completedMinor: bigint | number | null;
  voidedCount: bigint | number;
  voidedMinor: bigint | number | null;
};

type RawByProductRow = {
  productId: string;
  skuSnapshot: string;
  nameSnapshot: string;
  qtySold: bigint | number | null;
  revenueMinor: bigint | number | null;
};

type RawByCategoryRow = {
  category: string;
  qtySold: bigint | number | null;
  revenueMinor: bigint | number | null;
};

type RawByCashierRow = {
  cashierId: string;
  cashierNameSnapshot: string;
  completedCount: bigint | number;
  completedMinor: bigint | number | null;
  voidedCount: bigint | number;
  voidedMinor: bigint | number | null;
};

type RawByShiftRow = {
  shiftId: string;
  cashierId: string;
  cashierNameSnapshot: string;
  status: ShiftStatus;
  openedAt: Date;
  completedCount: bigint | number;
  completedMinor: bigint | number | null;
  voidedCount: bigint | number;
  voidedMinor: bigint | number | null;
};

export async function getSalesReport(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawQuery?: SalesReportQueryInput,
): Promise<SalesReportDTO> {
  assertPermission(actor, "reports:view");

  const { fromDate, toDate, limit, startUtc, endUtcExclusive } =
    parseReportQuery(rawQuery);

  return prisma.$transaction(
    async (tx) => {
      const completedSummaryRows = await tx.$queryRaw<
        RawCompletedSummaryRow[]
      >`
        SELECT
          COUNT(*)::bigint AS "completedCount",
          COALESCE(SUM(COALESCE("grossTotalMinor", "totalMinor")), 0)::bigint AS "completedGrossMinor",
          COALESCE(SUM("discountTotalMinor"), 0)::bigint AS "completedDiscountMinor",
          COALESCE(SUM("totalMinor"), 0)::bigint AS "completedSalesMinor"
        FROM "Sale"
        WHERE "createdAt" >= ${startUtc}
          AND "createdAt" < ${endUtcExclusive}
          AND "status" = 'COMPLETED'
      `;

      const voidedAgg = await tx.sale.aggregate({
        where: {
          createdAt: { gte: startUtc, lt: endUtcExclusive },
          status: "VOIDED",
        },
        _count: { id: true },
        _sum: { totalMinor: true },
      });

      const byDayRows = await tx.$queryRaw<RawByDayRow[]>`
        SELECT
          to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD') AS "date",
          COUNT(*) FILTER (WHERE "status" = 'COMPLETED') AS "completedCount",
          COALESCE(SUM("totalMinor") FILTER (WHERE "status" = 'COMPLETED'), 0) AS "completedMinor",
          COUNT(*) FILTER (WHERE "status" = 'VOIDED') AS "voidedCount",
          COALESCE(SUM("totalMinor") FILTER (WHERE "status" = 'VOIDED'), 0) AS "voidedMinor"
        FROM "Sale"
        WHERE "createdAt" >= ${startUtc} AND "createdAt" < ${endUtcExclusive}
        GROUP BY 1
        ORDER BY 1 ASC
        LIMIT 366
      `;

      const byProductRows = await tx.$queryRaw<RawByProductRow[]>`
        SELECT
          si."productId" AS "productId",
          si."skuSnapshot" AS "skuSnapshot",
          si."nameSnapshot" AS "nameSnapshot",
          COALESCE(SUM(si."qty"), 0) AS "qtySold",
          COALESCE(SUM(COALESCE(si."netLineTotalMinor", si."lineTotalMinor")), 0) AS "revenueMinor"
        FROM "SaleItem" si
        INNER JOIN "Sale" s ON s."id" = si."saleId"
        WHERE s."createdAt" >= ${startUtc}
          AND s."createdAt" < ${endUtcExclusive}
          AND s."status" = 'COMPLETED'
        GROUP BY si."productId", si."skuSnapshot", si."nameSnapshot"
        ORDER BY "revenueMinor" DESC, "qtySold" DESC
        LIMIT ${limit}
      `;

      const byCategoryRows = await tx.$queryRaw<RawByCategoryRow[]>`
        SELECT
          c."name" AS "category",
          COALESCE(SUM(si."qty"), 0) AS "qtySold",
          COALESCE(SUM(COALESCE(si."netLineTotalMinor", si."lineTotalMinor")), 0) AS "revenueMinor"
        FROM "SaleItem" si
        INNER JOIN "Sale" s ON s."id" = si."saleId"
        INNER JOIN "Product" p ON p."id" = si."productId"
        INNER JOIN "Category" c ON c."id" = p."categoryId"
        WHERE s."createdAt" >= ${startUtc}
          AND s."createdAt" < ${endUtcExclusive}
          AND s."status" = 'COMPLETED'
        GROUP BY c."name"
        ORDER BY "revenueMinor" DESC, "qtySold" DESC
        LIMIT ${limit}
      `;

      const byCashierRows = await tx.$queryRaw<RawByCashierRow[]>`
        SELECT
          "cashierId" AS "cashierId",
          "cashierNameSnapshot" AS "cashierNameSnapshot",
          COUNT(*) FILTER (WHERE "status" = 'COMPLETED') AS "completedCount",
          COALESCE(SUM("totalMinor") FILTER (WHERE "status" = 'COMPLETED'), 0) AS "completedMinor",
          COUNT(*) FILTER (WHERE "status" = 'VOIDED') AS "voidedCount",
          COALESCE(SUM("totalMinor") FILTER (WHERE "status" = 'VOIDED'), 0) AS "voidedMinor"
        FROM "Sale"
        WHERE "createdAt" >= ${startUtc} AND "createdAt" < ${endUtcExclusive}
        GROUP BY "cashierId", "cashierNameSnapshot"
        ORDER BY "completedMinor" DESC, "cashierNameSnapshot" ASC
        LIMIT ${limit}
      `;

      const byShiftRows = await tx.$queryRaw<RawByShiftRow[]>`
        SELECT
          s."shiftId" AS "shiftId",
          sh."cashierId" AS "cashierId",
          sh."cashierNameSnapshot" AS "cashierNameSnapshot",
          sh."status" AS "status",
          sh."openedAt" AS "openedAt",
          COUNT(*) FILTER (WHERE s."status" = 'COMPLETED') AS "completedCount",
          COALESCE(SUM(s."totalMinor") FILTER (WHERE s."status" = 'COMPLETED'), 0) AS "completedMinor",
          COUNT(*) FILTER (WHERE s."status" = 'VOIDED') AS "voidedCount",
          COALESCE(SUM(s."totalMinor") FILTER (WHERE s."status" = 'VOIDED'), 0) AS "voidedMinor"
        FROM "Sale" s
        INNER JOIN "Shift" sh ON sh."id" = s."shiftId"
        WHERE s."createdAt" >= ${startUtc}
          AND s."createdAt" < ${endUtcExclusive}
          AND s."shiftId" IS NOT NULL
        GROUP BY s."shiftId", sh."cashierId", sh."cashierNameSnapshot", sh."status", sh."openedAt"
        ORDER BY sh."openedAt" DESC
        LIMIT ${limit}
      `;

      const completedSummary = completedSummaryRows[0];
      const completedCount = Number(completedSummary?.completedCount ?? 0);
      const completedGrossMinor = Number(
        completedSummary?.completedGrossMinor ?? 0,
      );
      const completedDiscountMinor = Number(
        completedSummary?.completedDiscountMinor ?? 0,
      );
      const completedSalesMinor = Number(
        completedSummary?.completedSalesMinor ?? 0,
      );
      const voidedSalesMinor = voidedAgg._sum.totalMinor ?? 0;
      const voidedCount = voidedAgg._count.id;

      return {
        activity: await readActivity(tx, startUtc, endUtcExclusive),
        schemaVersion: CSV_SCHEMA_VERSION,
        fromDate,
        toDate,
        limit,
        summary: {
          completedGrossMinor,
          completedDiscountMinor,
          completedSalesMinor,
          completedCount,
          voidedSalesMinor,
          voidedCount,
          grossSalesMinor: completedSalesMinor + voidedSalesMinor,
          netSalesMinor: completedSalesMinor,
        },
        byDay: byDayRows.map((row) => ({
          date: row.date,
          completedCount: Number(row.completedCount),
          completedMinor: Number(row.completedMinor ?? 0),
          voidedCount: Number(row.voidedCount),
          voidedMinor: Number(row.voidedMinor ?? 0),
        })),
        byProduct: byProductRows.map((row) => ({
          productId: row.productId,
          sku: row.skuSnapshot,
          name: row.nameSnapshot,
          qtySold: Number(row.qtySold ?? 0),
          revenueMinor: Number(row.revenueMinor ?? 0),
        })),
        byCategory: byCategoryRows.map((row) => ({
          category: row.category,
          qtySold: Number(row.qtySold ?? 0),
          revenueMinor: Number(row.revenueMinor ?? 0),
        })),
        byCashier: byCashierRows.map((row) => ({
          cashierId: row.cashierId,
          cashierName: row.cashierNameSnapshot,
          completedCount: Number(row.completedCount),
          completedMinor: Number(row.completedMinor ?? 0),
          voidedCount: Number(row.voidedCount),
          voidedMinor: Number(row.voidedMinor ?? 0),
        })),
        byShift: byShiftRows.map((row) => ({
          shiftId: row.shiftId,
          cashierId: row.cashierId,
          cashierName: row.cashierNameSnapshot,
          status: row.status,
          openedAt: row.openedAt.toISOString(),
          completedCount: Number(row.completedCount),
          completedMinor: Number(row.completedMinor ?? 0),
          voidedCount: Number(row.voidedCount),
          voidedMinor: Number(row.voidedMinor ?? 0),
        })),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export async function exportSalesCsv(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawQuery?: SalesReportQueryInput,
): Promise<{ filename: string; csv: string; rowCount: number }> {
  assertPermission(actor, "reports:export");

  const { fromDate, toDate, startUtc, endUtcExclusive } =
    parseReportQuery(rawQuery);

  const sales = await prisma.sale.findMany({
    where: {
      createdAt: { gte: startUtc, lt: endUtcExclusive },
    },
    orderBy: { createdAt: "asc" },
    take: MAX_CSV_EXPORT_ROWS + 1,
    select: {
      invoiceNo: true,
      createdAt: true,
      status: true,
      cashierNameSnapshot: true,
      shiftId: true,
      totalMinor: true,
      voidReason: true,
      payment: {
        select: {
          method: true,
        },
      },
    },
  });

  if (sales.length > MAX_CSV_EXPORT_ROWS) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Sales export exceeds the ${MAX_CSV_EXPORT_ROWS}-row limit. Please narrow the date range and try again.`,
    );
  }

  const rows: SalesCsvRow[] = sales.map((sale) => ({
    schemaVersion: CSV_SCHEMA_VERSION,
    invoiceNo: sale.invoiceNo,
    createdAtBangkok: formatBangkokTimestamp(sale.createdAt),
    status: sale.status,
    cashierName: sale.cashierNameSnapshot,
    shiftId: sale.shiftId,
    paymentMethod: sale.payment?.method ?? null,
    totalBaht: minorToBahtInput(sale.totalMinor),
    voidReason: sale.voidReason,
  }));

  const csv = buildSalesCsv(rows);
  const filename = `ddpos-sales-${fromDate}-to-${toDate}.csv`;

  return {
    filename,
    csv,
    rowCount: rows.length,
  };
}

type RawOutOfShiftSummaryRow = {
  count: bigint | number;
  totalRefundMinor: bigint | number | null;
  managerReserveCount: bigint | number;
  managerReserveMinor: bigint | number | null;
  legacyUnknownCount: bigint | number;
  legacyUnknownMinor: bigint | number | null;
};

type RawOutOfShiftByDayRow = {
  date: string;
  count: bigint | number;
  totalRefundMinor: bigint | number | null;
};

type RawOutOfShiftItemRow = {
  saleId: string;
  invoiceNo: string;
  soldAt: Date;
  soldInShiftId: string | null;
  refundedAt: Date;
  actorUsername: string | null;
  auditChannel: string | null;
  amountMinor: number;
  reason: string | null;
};

function normalizeOutOfShiftChannel(
  auditChannel: string | null,
): OutOfShiftRefundChannel {
  return auditChannel === "OUT_OF_SHIFT_MANAGER"
    ? "OUT_OF_SHIFT_MANAGER"
    : "LEGACY_UNKNOWN";
}

/**
 * Manager-only reconciliation report for voids/refunds executed outside any open shift.
 * Grouped strictly by refund timestamp (COALESCE(refundConfirmedAt, voidedAt)) in Asia/Bangkok,
 * distinct from sales-date revenue reporting.
 */
export async function getOutOfShiftRefundReport(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawQuery?: SalesReportQueryInput,
): Promise<OutOfShiftRefundReportDTO> {
  assertPermission(actor, "reports:view");

  const { fromDate, toDate, limit, startUtc, endUtcExclusive } =
    parseReportQuery(rawQuery);

  return prisma.$transaction(
    async (tx) => {
      const summaryRows = await tx.$queryRaw<RawOutOfShiftSummaryRow[]>`
        SELECT
          COUNT(*)::bigint AS "count",
          COALESCE(SUM(s."totalMinor"), 0)::bigint AS "totalRefundMinor",
          COUNT(*) FILTER (WHERE al."refundChannel" = 'OUT_OF_SHIFT_MANAGER')::bigint AS "managerReserveCount",
          COALESCE(SUM(s."totalMinor") FILTER (WHERE al."refundChannel" = 'OUT_OF_SHIFT_MANAGER'), 0)::bigint AS "managerReserveMinor",
          COUNT(*) FILTER (WHERE al."refundChannel" IS DISTINCT FROM 'OUT_OF_SHIFT_MANAGER')::bigint AS "legacyUnknownCount",
          COALESCE(SUM(s."totalMinor") FILTER (WHERE al."refundChannel" IS DISTINCT FROM 'OUT_OF_SHIFT_MANAGER'), 0)::bigint AS "legacyUnknownMinor"
        FROM "Sale" s
        LEFT JOIN LATERAL (
          SELECT a."metadata"->>'refundChannel' AS "refundChannel"
          FROM "AuditLog" a
          WHERE a."action" = 'SALE_VOIDED'
            AND a."entityType" = 'Sale'
            AND a."entityId" = s."id"
          ORDER BY a."createdAt" DESC
          LIMIT 1
        ) al ON TRUE
        WHERE s."status" = 'VOIDED'
          AND s."voidedInShiftId" IS NULL
          AND COALESCE(s."refundConfirmedAt", s."voidedAt") >= ${startUtc}
          AND COALESCE(s."refundConfirmedAt", s."voidedAt") < ${endUtcExclusive}
      `;

      const byDayRows = await tx.$queryRaw<RawOutOfShiftByDayRow[]>`
        SELECT
          to_char((COALESCE(s."refundConfirmedAt", s."voidedAt") AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD') AS "date",
          COUNT(*)::bigint AS "count",
          COALESCE(SUM(s."totalMinor"), 0)::bigint AS "totalRefundMinor"
        FROM "Sale" s
        WHERE s."status" = 'VOIDED'
          AND s."voidedInShiftId" IS NULL
          AND COALESCE(s."refundConfirmedAt", s."voidedAt") >= ${startUtc}
          AND COALESCE(s."refundConfirmedAt", s."voidedAt") < ${endUtcExclusive}
        GROUP BY 1
        ORDER BY 1 ASC
        LIMIT 366
      `;

      const itemRows = await tx.$queryRaw<RawOutOfShiftItemRow[]>`
        SELECT
          s."id" AS "saleId",
          s."invoiceNo" AS "invoiceNo",
          s."createdAt" AS "soldAt",
          s."shiftId" AS "soldInShiftId",
          COALESCE(s."refundConfirmedAt", s."voidedAt") AS "refundedAt",
          u."username" AS "actorUsername",
          al."refundChannel" AS "auditChannel",
          s."totalMinor" AS "amountMinor",
          s."voidReason" AS "reason"
        FROM "Sale" s
        LEFT JOIN "User" u ON u."id" = s."voidedById"
        LEFT JOIN LATERAL (
          SELECT a."metadata"->>'refundChannel' AS "refundChannel"
          FROM "AuditLog" a
          WHERE a."action" = 'SALE_VOIDED'
            AND a."entityType" = 'Sale'
            AND a."entityId" = s."id"
          ORDER BY a."createdAt" DESC
          LIMIT 1
        ) al ON TRUE
        WHERE s."status" = 'VOIDED'
          AND s."voidedInShiftId" IS NULL
          AND COALESCE(s."refundConfirmedAt", s."voidedAt") >= ${startUtc}
          AND COALESCE(s."refundConfirmedAt", s."voidedAt") < ${endUtcExclusive}
        ORDER BY COALESCE(s."refundConfirmedAt", s."voidedAt") DESC, s."id" ASC
        LIMIT ${limit}
      `;

      const summary = summaryRows[0];

      return {
        schemaVersion: CSV_SCHEMA_VERSION,
        fromDate,
        toDate,
        timezone: DEFAULT_TIMEZONE,
        limit,
        summary: {
          count: Number(summary?.count ?? 0),
          totalRefundMinor: Number(summary?.totalRefundMinor ?? 0),
          managerReserveCount: Number(summary?.managerReserveCount ?? 0),
          managerReserveMinor: Number(summary?.managerReserveMinor ?? 0),
          legacyUnknownCount: Number(summary?.legacyUnknownCount ?? 0),
          legacyUnknownMinor: Number(summary?.legacyUnknownMinor ?? 0),
        },
        byDay: byDayRows.map((row) => ({
          date: row.date,
          count: Number(row.count),
          totalRefundMinor: Number(row.totalRefundMinor ?? 0),
        })),
        items: itemRows.map((row) => ({
          saleId: row.saleId,
          invoiceNo: row.invoiceNo,
          soldAt: row.soldAt.toISOString(),
          soldInShiftId: row.soldInShiftId,
          refundedAt: row.refundedAt.toISOString(),
          actorUsername: row.actorUsername ?? "unknown",
          channel: normalizeOutOfShiftChannel(row.auditChannel),
          amountMinor: row.amountMinor,
          reason: row.reason,
        })),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export async function exportOutOfShiftRefundCsv(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawQuery?: SalesReportQueryInput,
): Promise<{ filename: string; csv: string; rowCount: number }> {
  assertPermission(actor, "reports:export");

  const { fromDate, toDate, startUtc, endUtcExclusive } =
    parseReportQuery(rawQuery);

  const itemRows = await prisma.$queryRaw<RawOutOfShiftItemRow[]>`
    SELECT
      s."id" AS "saleId",
      s."invoiceNo" AS "invoiceNo",
      s."createdAt" AS "soldAt",
      s."shiftId" AS "soldInShiftId",
      COALESCE(s."refundConfirmedAt", s."voidedAt") AS "refundedAt",
      u."username" AS "actorUsername",
      al."refundChannel" AS "auditChannel",
      s."totalMinor" AS "amountMinor",
      s."voidReason" AS "reason"
    FROM "Sale" s
    LEFT JOIN "User" u ON u."id" = s."voidedById"
    LEFT JOIN LATERAL (
      SELECT a."metadata"->>'refundChannel' AS "refundChannel"
      FROM "AuditLog" a
      WHERE a."action" = 'SALE_VOIDED'
        AND a."entityType" = 'Sale'
        AND a."entityId" = s."id"
      ORDER BY a."createdAt" DESC
      LIMIT 1
    ) al ON TRUE
    WHERE s."status" = 'VOIDED'
      AND s."voidedInShiftId" IS NULL
      AND COALESCE(s."refundConfirmedAt", s."voidedAt") >= ${startUtc}
      AND COALESCE(s."refundConfirmedAt", s."voidedAt") < ${endUtcExclusive}
    ORDER BY COALESCE(s."refundConfirmedAt", s."voidedAt") ASC, s."id" ASC
    LIMIT ${MAX_CSV_EXPORT_ROWS + 1}
  `;

  if (itemRows.length > MAX_CSV_EXPORT_ROWS) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Out-of-shift refund export exceeds the ${MAX_CSV_EXPORT_ROWS}-row limit. Please narrow the date range and try again.`,
    );
  }

  const rows: OutOfShiftRefundCsvRow[] = itemRows.map((row) => ({
    schemaVersion: CSV_SCHEMA_VERSION,
    invoiceNo: row.invoiceNo,
    refundedAtBangkok: formatBangkokTimestamp(row.refundedAt),
    soldAtBangkok: formatBangkokTimestamp(row.soldAt),
    soldInShiftId: row.soldInShiftId,
    actorUsername: row.actorUsername ?? "unknown",
    channel: normalizeOutOfShiftChannel(row.auditChannel),
    amountBaht: minorToBahtInput(row.amountMinor),
    reason: row.reason,
  }));

  const csv = buildOutOfShiftRefundCsv(rows);
  const filename = `ddpos-out-of-shift-refunds-${fromDate}-to-${toDate}.csv`;

  return {
    filename,
    csv,
    rowCount: rows.length,
  };
}

export async function exportActivityCsv(prisma: PrismaClient, actor: AuthUser | null | undefined,
  raw?: SalesReportQueryInput) {
  assertPermission(actor, "reports:export");
  const { fromDate, toDate, startUtc, endUtcExclusive } = parseReportQuery(raw);
  const activity = await prisma.$transaction(tx => readActivity(tx, startUtc, endUtcExclusive),
    { isolationLevel: "RepeatableRead" });
  const { csv, rowCount } = buildActivityCsv(activity, fromDate, toDate, MAX_CSV_EXPORT_ROWS);
  return { csv, rowCount, filename: `activity-${fromDate}-${toDate}.csv` };
}
