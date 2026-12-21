import type { Prisma, PrismaClient, SaleStatus } from "@/generated/prisma/client";
import { assertPermission, hasPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import { getBangkokDayRange } from "@/lib/time";
import {
  listSalesQuerySchema,
  voidSaleSchema,
  type ListSalesQuery,
  type VoidSaleInput,
} from "./schema";
import { mapSaleToReceiptDTO, type ReceiptDTO } from "./service";

export interface SaleSummaryDTO {
  id: string;
  invoiceNo: string;
  createdAt: string;
  cashierId: string;
  cashierName: string;
  status: SaleStatus;
  currency: string;
  totalMinor: number;
  itemCount: number;
  voidedAt: string | null;
  voidReason: string | null;
  voidedByUsername: string | null;
  refundConfirmedAt: string | null;
}

export interface SaleListResult {
  items: SaleSummaryDTO[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  summary: {
    completedCount: number;
    completedTotalMinor: number;
    voidedCount: number;
    voidedTotalMinor: number;
  };
}

export interface DashboardChartPoint {
  key: string;
  label: string;
  totalMinor: number;
  ordersCount: number;
}

export interface DashboardTopProduct {
  productId: string;
  name: string;
  category: string;
  imageUrl: string | null;
  qtySold: number;
  revenueMinor: number;
}

export interface DashboardLowStockProduct {
  id: string;
  name: string;
  category: string;
  imageUrl: string | null;
  stockQty: number;
  lowStockThreshold: number;
  unitName: string;
}

export interface DashboardSummaryDTO {
  dateStr: string;
  todayCompletedSalesMinor: number;
  todayCompletedOrdersCount: number;
  todayVoidedSalesMinor: number;
  todayVoidedOrdersCount: number;
  yesterdayCompletedSalesMinor: number;
  yesterdayCompletedOrdersCount: number;
  yesterdayVoidedOrdersCount: number;
  activeProductsCount: number;
  totalProductsCount: number;
  lowStockProductsCount: number;
  hourlySalesToday: DashboardChartPoint[];
  dailySales7d: DashboardChartPoint[];
  dailySales30d: DashboardChartPoint[];
  topSellingProductsToday: DashboardTopProduct[];
  lowStockProducts: DashboardLowStockProduct[];
  recentSales: Array<{
    id: string;
    invoiceNo: string;
    cashierName: string;
    status: SaleStatus;
    totalMinor: number;
    createdAt: string;
  }>;
}

export async function listSales(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawQuery?: ListSalesQuery,
): Promise<SaleListResult> {
  assertPermission(actor, "transactions:view_own");

  const parsed = listSalesQuerySchema.safeParse(rawQuery ?? {});
  if (!parsed.success) {
    throw new AppError("VALIDATION_ERROR", "Invalid transaction filter query.");
  }

  const query = parsed.data;
  const where: Prisma.SaleWhereInput = {};

  // Cashiers are strictly scoped to their own sales on the server
  if (!hasPermission(actor, "transactions:view_all")) {
    where.cashierId = actor.id;
  }

  if (query.invoice) {
    where.invoiceNo = { contains: query.invoice, mode: "insensitive" };
  }

  if (query.status !== "all") {
    where.status = query.status;
  }

  if (query.fromDate || query.toDate) {
    const createdAtFilter: Prisma.DateTimeFilter = {};
    if (query.fromDate) {
      createdAtFilter.gte = getBangkokDayRange(query.fromDate).startUtc;
    }
    if (query.toDate) {
      createdAtFilter.lt = getBangkokDayRange(query.toDate).endUtcExclusive;
    }
    where.createdAt = createdAtFilter;
  }

  // Summary base filter respects cashier scope + date + invoice (regardless of status tab)
  const summaryBaseWhere: Prisma.SaleWhereInput = { ...where };
  delete summaryBaseWhere.status;

  const [totalCount, rows, completedAgg, voidedAgg] = await Promise.all([
    prisma.sale.count({ where }),
    prisma.sale.findMany({
      where,
      select: {
        id: true,
        invoiceNo: true,
        createdAt: true,
        cashierId: true,
        cashierNameSnapshot: true,
        status: true,
        currency: true,
        totalMinor: true,
        voidedAt: true,
        voidReason: true,
        refundConfirmedAt: true,
        voidedBy: { select: { username: true } },
        items: { select: { qty: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.sale.aggregate({
      where: { ...summaryBaseWhere, status: "COMPLETED" },
      _count: { id: true },
      _sum: { totalMinor: true },
    }),
    prisma.sale.aggregate({
      where: { ...summaryBaseWhere, status: "VOIDED" },
      _count: { id: true },
      _sum: { totalMinor: true },
    }),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalCount / query.pageSize));

  return {
    items: rows.map((row) => ({
      id: row.id,
      invoiceNo: row.invoiceNo,
      createdAt: row.createdAt.toISOString(),
      cashierId: row.cashierId,
      cashierName: row.cashierNameSnapshot,
      status: row.status,
      currency: row.currency,
      totalMinor: row.totalMinor,
      itemCount: row.items.reduce((sum, i) => sum + i.qty, 0),
      voidedAt: row.voidedAt ? row.voidedAt.toISOString() : null,
      voidReason: row.voidReason,
      voidedByUsername: row.voidedBy?.username ?? null,
      refundConfirmedAt: row.refundConfirmedAt
        ? row.refundConfirmedAt.toISOString()
        : null,
    })),
    page: Math.min(query.page, totalPages),
    pageSize: query.pageSize,
    totalCount,
    totalPages,
    summary: {
      completedCount: completedAgg._count.id,
      completedTotalMinor: completedAgg._sum.totalMinor ?? 0,
      voidedCount: voidedAgg._count.id,
      voidedTotalMinor: voidedAgg._sum.totalMinor ?? 0,
    },
  };
}

export async function getSaleReceipt(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  saleId: string,
): Promise<ReceiptDTO> {
  assertPermission(actor, "transactions:view_own");

  const trimmedId = saleId.trim();
  if (!trimmedId) {
    throw new AppError("VALIDATION_ERROR", "Sale ID is required.");
  }

  const sale = await prisma.sale.findUnique({
    where: { id: trimmedId },
    include: {
      items: { orderBy: { id: "asc" } },
      payment: true,
      discounts: { orderBy: { id: "asc" } },
    },
  });

  if (!sale || !sale.payment) {
    throw new AppError("NOT_FOUND", "Sale not found.");
  }

  if (
    !hasPermission(actor, "transactions:view_all") &&
    sale.cashierId !== actor.id
  ) {
    throw new AppError(
      "FORBIDDEN",
      "You do not have permission to view this sale.",
    );
  }

  return mapSaleToReceiptDTO(sale, sale.items, sale.payment, sale.discounts);
}

export async function voidSale(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: VoidSaleInput,
): Promise<ReceiptDTO> {
  assertPermission(actor, "transactions:void");

  const parsed = voidSaleSchema.safeParse(rawInput);
  if (!parsed.success) {
    const raw = parsed.error.flatten().fieldErrors;
    const fieldErrors: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (v && v.length > 0) fieldErrors[k] = v;
    }
    throw new AppError(
      "VALIDATION_ERROR",
      "Void reason and cash refund confirmation are required.",
      fieldErrors,
    );
  }

  const input = parsed.data;

  return prisma.$transaction(async (tx) => {
    const now = new Date();

    // Lock order: Shift -> Sale -> Product
    const actorShiftRows = await tx.$queryRaw<
      Array<{ id: string; status: "OPEN" | "CLOSED" }>
    >`
      SELECT "id", "status"
      FROM "Shift"
      WHERE "cashierId" = ${actor.id} AND "status" = 'OPEN'
      ORDER BY "id" ASC
      FOR UPDATE
    `;
    const actorOpenShift =
      actorShiftRows[0]?.status === "OPEN" ? actorShiftRows[0] : null;

    const existingSale = await tx.sale.findUnique({
      where: { id: input.saleId },
      select: { id: true, status: true, cashierId: true },
    });

    if (!existingSale) {
      throw new AppError("NOT_FOUND", "Sale not found.");
    }

    if (existingSale.status !== "COMPLETED") {
      throw new AppError("CONFLICT", "This sale has already been voided.");
    }

    const voidedInShiftId = actorOpenShift?.id ?? null;
    const refundChannel = voidedInShiftId
      ? "SHIFT_DRAWER"
      : "OUT_OF_SHIFT_MANAGER";

    // Atomic single-void guard: only transitions COMPLETED -> VOIDED once
    const updated = await tx.sale.updateMany({
      where: {
        id: input.saleId,
        status: "COMPLETED",
      },
      data: {
        status: "VOIDED",
        voidedAt: now,
        voidedById: actor.id,
        voidReason: input.reason,
        refundConfirmedAt: now,
        voidedInShiftId,
      },
    });

    if (updated.count !== 1) {
      const existing = await tx.sale.findUnique({
        where: { id: input.saleId },
        select: { id: true, status: true },
      });

      if (!existing) {
        throw new AppError("NOT_FOUND", "Sale not found.");
      }

      throw new AppError("CONFLICT", "This sale has already been voided.");
    }

    const sale = await tx.sale.findUniqueOrThrow({
      where: { id: input.saleId },
      include: {
        items: { orderBy: { productId: "asc" } },
        payment: true,
        discounts: { orderBy: { id: "asc" } },
      },
    });

    if (!sale.payment) {
      throw new AppError("INTERNAL_ERROR", "Sale payment record is missing.");
    }

    // Reverse stock in deterministic real productId order (bundle components instead of virtual bundle SKU)
    const stockRestorePlan = new Map<string, number>();
    for (const item of sale.items) {
      const snapshotEntries = Array.isArray(item.bundleComponentsSnapshot)
        ? item.bundleComponentsSnapshot.filter(
            (entry): entry is { productId: string; qty: number } =>
              Boolean(entry) &&
              typeof entry === "object" &&
              typeof (entry as { productId?: unknown }).productId === "string" &&
              (entry as { productId: string }).productId.length > 0 &&
              typeof (entry as { qty?: unknown }).qty === "number" &&
              Number.isInteger((entry as { qty: number }).qty) &&
              (entry as { qty: number }).qty > 0,
          )
        : [];

      if (snapshotEntries.length > 0) {
        for (const comp of snapshotEntries) {
          stockRestorePlan.set(
            comp.productId,
            (stockRestorePlan.get(comp.productId) ?? 0) + comp.qty,
          );
        }
      } else {
        stockRestorePlan.set(
          item.productId,
          (stockRestorePlan.get(item.productId) ?? 0) + item.qty,
        );
      }
    }

    const sortedRestores = [...stockRestorePlan.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    );

    for (const [productId, restoreQty] of sortedRestores) {
      await tx.product.update({
        where: { id: productId },
        data: { stockQty: { increment: restoreQty } },
      });

      await tx.inventoryMovement.create({
        data: {
          productId,
          delta: restoreQty,
          reason: `SALE_VOID_REVERSAL: ${input.reason}`,
          saleId: sale.id,
          actorId: actor.id,
        },
      });
    }

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "SALE_VOIDED",
        entityType: "Sale",
        entityId: sale.id,
        metadata: {
          invoiceNo: sale.invoiceNo,
          totalMinor: sale.totalMinor,
          reason: input.reason,
          refundConfirmed: true,
          voidedInShiftId,
          refundChannel,
        },
      },
    });

    const itemsById = [...sale.items].sort((a, b) => a.id.localeCompare(b.id));
    return mapSaleToReceiptDTO(sale, itemsById, sale.payment, sale.discounts);
  });
}

export async function getDashboardSummary(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  now = new Date(),
): Promise<DashboardSummaryDTO> {
  assertPermission(actor, "dashboard:view");

  const bangkokDateFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const dateStr = bangkokDateFmt.format(now);
  const { startUtc, endUtcExclusive } = getBangkokDayRange(dateStr);

  const shiftDateStr = (base: string, daysDelta: number): string => {
    const [y, m, d] = base.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + daysDelta));
    return dt.toISOString().slice(0, 10);
  };

  const yesterdayStr = shiftDateStr(dateStr, -1);
  const yesterdayRange = getBangkokDayRange(yesterdayStr);
  const range30dStartStr = shiftDateStr(dateStr, -29);
  const range30dStartUtc = getBangkokDayRange(range30dStartStr).startUtc;

  const todayWhere: Prisma.SaleWhereInput = {
    createdAt: {
      gte: startUtc,
      lt: endUtcExclusive,
    },
  };

  const yesterdayWhere: Prisma.SaleWhereInput = {
    createdAt: {
      gte: yesterdayRange.startUtc,
      lt: yesterdayRange.endUtcExclusive,
    },
  };

  const [
    completedAgg,
    voidedAgg,
    yesterdayCompletedAgg,
    yesterdayVoidedAgg,
    activeProductsCount,
    totalProductsCount,
    lowStockRows,
    recentSales,
    sales30dRows,
    todayCompletedItems,
  ] = await Promise.all([
    prisma.sale.aggregate({
      where: { ...todayWhere, status: "COMPLETED" },
      _count: { id: true },
      _sum: { totalMinor: true },
    }),
    prisma.sale.aggregate({
      where: { ...todayWhere, status: "VOIDED" },
      _count: { id: true },
      _sum: { totalMinor: true },
    }),
    prisma.sale.aggregate({
      where: { ...yesterdayWhere, status: "COMPLETED" },
      _count: { id: true },
      _sum: { totalMinor: true },
    }),
    prisma.sale.aggregate({
      where: { ...yesterdayWhere, status: "VOIDED" },
      _count: { id: true },
    }),
    prisma.product.count({ where: { active: true } }),
    prisma.product.count(),
    prisma.$queryRaw<Array<DashboardLowStockProduct & { count: bigint }>>`
      SELECT p."id", p."name", c."name" AS "category", p."imageUrl",
             p."stockQty", p."lowStockThreshold", p."unitName",
             COUNT(*) OVER () AS count
      FROM "Product" p
      JOIN "Category" c ON c."id" = p."categoryId"
      WHERE p."active" = true AND p."stockQty" <= p."lowStockThreshold"
      ORDER BY p."stockQty"::numeric / GREATEST(1, p."lowStockThreshold"),
               p."stockQty", p."name", p."id"
      LIMIT 6
    `,
    prisma.sale.findMany({
      select: {
        id: true,
        invoiceNo: true,
        cashierNameSnapshot: true,
        status: true,
        totalMinor: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: "desc" }],
      take: 6,
    }),
    prisma.sale.findMany({
      where: {
        status: "COMPLETED",
        createdAt: {
          gte: range30dStartUtc,
          lt: endUtcExclusive,
        },
      },
      select: {
        createdAt: true,
        totalMinor: true,
      },
    }),
    prisma.saleItem.findMany({
      where: {
        sale: {
          ...todayWhere,
          status: "COMPLETED",
        },
      },
      select: {
        productId: true,
        nameSnapshot: true,
        qty: true,
        lineTotalMinor: true,
        product: {
          select: {
            categoryMaster: { select: { name: true } },
            imageUrl: true,
          },
        },
      },
    }),
  ]);

  const lowStockProductsCount = Number(lowStockRows[0]?.count ?? 0);

  // Build hourly buckets for today (Asia/Bangkok)
  const bangkokHourFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    hour12: false,
  });
  const hourlyMap = new Map<number, { totalMinor: number; ordersCount: number }>();
  const dailyMap = new Map<string, { totalMinor: number; ordersCount: number }>();

  let minActiveHour = 8;
  let maxActiveHour = 18;

  for (const row of sales30dRows) {
    const rowDate = bangkokDateFmt.format(row.createdAt);
    const dayEntry = dailyMap.get(rowDate) ?? { totalMinor: 0, ordersCount: 0 };
    dayEntry.totalMinor += row.totalMinor;
    dayEntry.ordersCount += 1;
    dailyMap.set(rowDate, dayEntry);

    if (rowDate === dateStr) {
      const hour = Number(bangkokHourFmt.format(row.createdAt));
      if (Number.isFinite(hour)) {
        const clampedHour = hour === 24 ? 0 : hour;
        if (clampedHour < minActiveHour) minActiveHour = clampedHour;
        if (clampedHour > maxActiveHour) maxActiveHour = clampedHour;
        const hourEntry = hourlyMap.get(clampedHour) ?? {
          totalMinor: 0,
          ordersCount: 0,
        };
        hourEntry.totalMinor += row.totalMinor;
        hourEntry.ordersCount += 1;
        hourlyMap.set(clampedHour, hourEntry);
      }
    }
  }

  const hourlySalesToday: DashboardChartPoint[] = [];
  for (let h = minActiveHour; h <= maxActiveHour; h++) {
    const entry = hourlyMap.get(h) ?? { totalMinor: 0, ordersCount: 0 };
    const hh = String(h).padStart(2, "0");
    hourlySalesToday.push({
      key: `${hh}:00`,
      label: `${hh}:00`,
      totalMinor: entry.totalMinor,
      ordersCount: entry.ordersCount,
    });
  }

  const shortThaiDateFmt = new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
  });

  const buildDailySeries = (days: number): DashboardChartPoint[] => {
    const series: DashboardChartPoint[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const dStr = shiftDateStr(dateStr, -i);
      const entry = dailyMap.get(dStr) ?? { totalMinor: 0, ordersCount: 0 };
      const dt = new Date(`${dStr}T12:00:00+07:00`);
      series.push({
        key: dStr,
        label: shortThaiDateFmt.format(dt),
        totalMinor: entry.totalMinor,
        ordersCount: entry.ordersCount,
      });
    }
    return series;
  };

  const dailySales7d = buildDailySeries(7);
  const dailySales30d = buildDailySeries(30);

  // Top selling products today (completed sales)
  const topProductMap = new Map<string, DashboardTopProduct>();
  for (const item of todayCompletedItems) {
    const existing = topProductMap.get(item.productId) ?? {
      productId: item.productId,
      name: item.nameSnapshot,
      category: item.product?.categoryMaster.name ?? "",
      imageUrl: item.product?.imageUrl ?? null,
      qtySold: 0,
      revenueMinor: 0,
    };
    existing.qtySold += item.qty;
    existing.revenueMinor += item.lineTotalMinor;
    topProductMap.set(item.productId, existing);
  }
  const topSellingProductsToday = [...topProductMap.values()]
    .sort((a, b) => b.qtySold - a.qtySold || b.revenueMinor - a.revenueMinor)
    .slice(0, 5);

  const lowStockProducts: DashboardLowStockProduct[] = lowStockRows.map(
    ({ id, name, category, imageUrl, stockQty, lowStockThreshold, unitName }) =>
      ({ id, name, category, imageUrl, stockQty, lowStockThreshold, unitName }),
  );

  return {
    dateStr,
    todayCompletedSalesMinor: completedAgg._sum.totalMinor ?? 0,
    todayCompletedOrdersCount: completedAgg._count.id,
    todayVoidedSalesMinor: voidedAgg._sum.totalMinor ?? 0,
    todayVoidedOrdersCount: voidedAgg._count.id,
    yesterdayCompletedSalesMinor: yesterdayCompletedAgg._sum.totalMinor ?? 0,
    yesterdayCompletedOrdersCount: yesterdayCompletedAgg._count.id,
    yesterdayVoidedOrdersCount: yesterdayVoidedAgg._count.id,
    activeProductsCount,
    totalProductsCount,
    lowStockProductsCount,
    hourlySalesToday,
    dailySales7d,
    dailySales30d,
    topSellingProductsToday,
    lowStockProducts,
    recentSales: recentSales.map((s) => ({
      id: s.id,
      invoiceNo: s.invoiceNo,
      cashierName: s.cashierNameSnapshot,
      status: s.status,
      totalMinor: s.totalMinor,
      createdAt: s.createdAt.toISOString(),
    })),
  };
}
