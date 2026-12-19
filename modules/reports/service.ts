import type { PrismaClient, ShiftStatus } from "@/generated/prisma/client";
import { DEFAULT_TIMEZONE, minorToBahtInput } from "@/lib/currency";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import { getBangkokDayRange } from "@/lib/time";
import { buildSalesCsv, CSV_SCHEMA_VERSION, type SalesCsvRow } from "./csv";
import { salesReportQuerySchema, type SalesReportQueryInput } from "./schema";

export type { SalesCsvRow };

export interface SalesReportSummaryDTO {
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

  const [
    completedAgg,
    voidedAgg,
    byDayRows,
    byProductRows,
    byCategoryRows,
    byCashierRows,
    byShiftRows,
  ] = await Promise.all([
    prisma.sale.aggregate({
      where: {
        createdAt: { gte: startUtc, lt: endUtcExclusive },
        status: "COMPLETED",
      },
      _count: { id: true },
      _sum: { totalMinor: true },
    }),
    prisma.sale.aggregate({
      where: {
        createdAt: { gte: startUtc, lt: endUtcExclusive },
        status: "VOIDED",
      },
      _count: { id: true },
      _sum: { totalMinor: true },
    }),
    prisma.$queryRaw<RawByDayRow[]>`
      SELECT
        to_char("createdAt" AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD') AS "date",
        COUNT(*) FILTER (WHERE "status" = 'COMPLETED') AS "completedCount",
        COALESCE(SUM("totalMinor") FILTER (WHERE "status" = 'COMPLETED'), 0) AS "completedMinor",
        COUNT(*) FILTER (WHERE "status" = 'VOIDED') AS "voidedCount",
        COALESCE(SUM("totalMinor") FILTER (WHERE "status" = 'VOIDED'), 0) AS "voidedMinor"
      FROM "Sale"
      WHERE "createdAt" >= ${startUtc} AND "createdAt" < ${endUtcExclusive}
      GROUP BY 1
      ORDER BY 1 ASC
      LIMIT 366
    `,
    prisma.$queryRaw<RawByProductRow[]>`
      SELECT
        si."productId" AS "productId",
        si."skuSnapshot" AS "skuSnapshot",
        si."nameSnapshot" AS "nameSnapshot",
        COALESCE(SUM(si."qty"), 0) AS "qtySold",
        COALESCE(SUM(si."lineTotalMinor"), 0) AS "revenueMinor"
      FROM "SaleItem" si
      INNER JOIN "Sale" s ON s."id" = si."saleId"
      WHERE s."createdAt" >= ${startUtc}
        AND s."createdAt" < ${endUtcExclusive}
        AND s."status" = 'COMPLETED'
      GROUP BY si."productId", si."skuSnapshot", si."nameSnapshot"
      ORDER BY "revenueMinor" DESC, "qtySold" DESC
      LIMIT ${limit}
    `,
    prisma.$queryRaw<RawByCategoryRow[]>`
      SELECT
        p."category" AS "category",
        COALESCE(SUM(si."qty"), 0) AS "qtySold",
        COALESCE(SUM(si."lineTotalMinor"), 0) AS "revenueMinor"
      FROM "SaleItem" si
      INNER JOIN "Sale" s ON s."id" = si."saleId"
      INNER JOIN "Product" p ON p."id" = si."productId"
      WHERE s."createdAt" >= ${startUtc}
        AND s."createdAt" < ${endUtcExclusive}
        AND s."status" = 'COMPLETED'
      GROUP BY p."category"
      ORDER BY "revenueMinor" DESC, "qtySold" DESC
      LIMIT ${limit}
    `,
    prisma.$queryRaw<RawByCashierRow[]>`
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
    `,
    prisma.$queryRaw<RawByShiftRow[]>`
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
    `,
  ]);

  const completedSalesMinor = completedAgg._sum.totalMinor ?? 0;
  const completedCount = completedAgg._count.id;
  const voidedSalesMinor = voidedAgg._sum.totalMinor ?? 0;
  const voidedCount = voidedAgg._count.id;

  return {
    schemaVersion: CSV_SCHEMA_VERSION,
    fromDate,
    toDate,
    limit,
    summary: {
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
    take: MAX_CSV_EXPORT_ROWS,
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
