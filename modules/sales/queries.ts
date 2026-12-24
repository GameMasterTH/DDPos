import type { Prisma, PrismaClient, SaleStatus } from "@/generated/prisma/client";
import { assertPermission, hasPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import { getBangkokDateString, getBangkokDayRange } from "@/lib/time";
import { depositAtAverage, depositValue } from "@/modules/costing/valuation";
import { lockPhysicalProducts } from "@/modules/inventory/locks";
import { activePhysicalStock } from "@/modules/inventory/stock-read";
import {
  listSalesQuerySchema,
  voidSaleSchema,
  type ListSalesQuery,
  type VoidSaleInput,
} from "./schema";
import { mapSaleToReceiptDTO, readReceiptParts, type ReceiptDTO } from "./service";

export interface SaleSummaryDTO {
  orderNo?: string | null;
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
  reservedQty: number;
  availableQty: number;
  lowStockThreshold: number;
  unitName: string;
}

export interface DashboardSummaryDTO {
  dateStr: string;
  todaySalesMinor: number;
  todaySalesCount: number;
  todayRefundsMinor: number;
  todayRefundsCount: number;
  todayNetMinor: number;
  yesterdaySalesMinor: number;
  yesterdaySalesCount: number;
  // Transaction-history totals use current status and the sale date.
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
  operations: {
    orders: { drafts: number; confirmed: number; ready: number; unallocated: number } | null;
    production: { plannedBatches: number; activeBatches: number; plannedUnits: number; activePlannedUnits: number } | null;
  };
  recentSales: Array<{
    id: string;
    invoiceNo: string;
    cashierName: string;
    status: SaleStatus;
    totalMinor: number;
    createdAt: string;
  }>;
}

interface DashboardFeatures {
  orders?: boolean;
  production?: boolean;
}

interface DashboardActivityRow {
  day: string;
  hour: number;
  salesMinor: bigint;
  salesCount: bigint;
  completedMinor: bigint;
  completedCount: bigint;
  voidedMinor: bigint;
  voidedCount: bigint;
  refundsMinor: bigint;
  refundsCount: bigint;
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
        order: { select: { orderNo: true } },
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
      orderNo: row.order?.orderNo ?? null,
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

export type VoidReturnValueRequirement = {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
};

function planStockReturn(items: { productId: string; qty: number; bundleComponentsSnapshot: Prisma.JsonValue }[]) {
  const quantities = new Map<string, number>();
  for (const item of items) {
    const parts = Array.isArray(item.bundleComponentsSnapshot)
      ? item.bundleComponentsSnapshot.filter(
        (entry): entry is { productId: string; qty: number } =>
          entry !== null && typeof entry === "object" && !Array.isArray(entry) &&
          typeof entry.productId === "string" && entry.productId.length > 0 &&
          typeof entry.qty === "number" && Number.isInteger(entry.qty) && entry.qty > 0,
      )
      : [];
    for (const { productId, qty } of parts.length ? parts : [item]) {
      quantities.set(productId, (quantities.get(productId) ?? 0) + qty);
    }
  }
  return quantities;
}

async function originalReturnValues(tx: Prisma.TransactionClient, saleId: string, quantities: Map<string, number>) {
  const originalMovements = await tx.inventoryMovement.findMany({
    where: { saleId, reason: "SALE", valueDeltaMinor: { not: null } },
    select: { productId: true, delta: true, valueDeltaMinor: true },
  });
  const values = new Map<string, bigint>();
  for (const { productId, delta, valueDeltaMinor } of originalMovements) {
    const restoreQty = quantities.get(productId);
    if (
      restoreQty === undefined || values.has(productId) || delta !== -restoreQty ||
      valueDeltaMinor === null || valueDeltaMinor > BigInt(0)
    ) {
      throw new AppError("INTERNAL_ERROR", "Original sale stock and cost movements do not reconcile.");
    }
    values.set(productId, -valueDeltaMinor);
  }
  return values;
}

async function requiredReturnValues(
  tx: Prisma.TransactionClient,
  quantities: Map<string, number>,
  originalValues: Map<string, bigint>,
): Promise<VoidReturnValueRequirement[]> {
  const unknown = [...quantities.keys()].filter(productId => !originalValues.has(productId));
  if (!unknown.length) return [];
  const products = await tx.product.findMany({
    where: { id: { in: unknown }, isBundle: false, stockQty: 0, valuation: { isNot: null } },
    select: { id: true, sku: true, name: true },
    orderBy: [{ sku: "asc" }, { id: "asc" }],
  });
  return products.map(({ id, sku, name }) => ({ productId: id, sku, name, quantity: quantities.get(id)! }));
}

export async function getVoidReturnValueRequirements(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawSaleId: unknown,
): Promise<VoidReturnValueRequirement[]> {
  assertPermission(actor, "transactions:void");
  const saleId = typeof rawSaleId === "string" ? rawSaleId.trim() : "";
  if (saleId.length === 0 || saleId.length > 128) throw new AppError("VALIDATION_ERROR", "Sale ID is required.");
  return prisma.$transaction(async tx => {
    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      select: {
        status: true,
        items: { select: { productId: true, qty: true, bundleComponentsSnapshot: true } },
      },
    });
    if (!sale) throw new AppError("NOT_FOUND", "Sale not found.");
    if (sale.status !== "COMPLETED") throw new AppError("CONFLICT", "This sale has already been voided.");
    const quantities = planStockReturn(sale.items);
    const values = await originalReturnValues(tx, saleId, quantities);
    return requiredReturnValues(tx, quantities, values);
  }, { isolationLevel: "RepeatableRead" });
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
      "Check the void reason, cash refund confirmation, and any return costs.",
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
      select: { id: true, status: true, cashierId: true, order: { select: { id: true } } },
    });

    if (!existingSale) {
      throw new AppError("NOT_FOUND", "Sale not found.");
    }

    if (existingSale.status !== "COMPLETED") {
      throw new AppError("CONFLICT", "This sale has already been voided.");
    }

    if (existingSale.order && !input.fullReturnConfirmed) {
      throw new AppError("VALIDATION_ERROR", "กรุณายืนยันว่าได้รับคืนสินค้าครบและขายต่อได้ทุกชิ้น");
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
    });
    const { items, payment, discounts } = await readReceiptParts(tx, sale.id);

    if (!payment) {
      throw new AppError("INTERNAL_ERROR", "Sale payment record is missing.");
    }

    const stockRestorePlan = planStockReturn(items);
    const restoreValues = await originalReturnValues(tx, sale.id, stockRestorePlan);
    await lockPhysicalProducts(tx, [...stockRestorePlan.keys()]);
    const required = await requiredReturnValues(tx, stockRestorePlan, restoreValues);
    const manual = new Map(input.returnValues?.map(({ productId, valueMinor }) => [productId, valueMinor]));
    if (required.length !== manual.size || required.some(({ productId }) => !manual.has(productId))) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Enter the actual total return cost for each listed SKU. Review the current requirements and try again.",
      );
    }

    const fallbackValues: { productId: string; valueMinor: string; basis: string }[] = [];
    for (const [productId, restoreQty] of stockRestorePlan) {
      const restoredCost = restoreValues.get(productId);
      const manualCost = manual.get(productId);
      const valueDeltaMinor = restoredCost === undefined
        ? await depositAtAverage(tx, productId, restoreQty, manualCost)
        : await depositValue(tx, productId, restoredCost);
      if (restoredCost !== undefined && valueDeltaMinor !== restoredCost) {
        throw new AppError("INTERNAL_ERROR", "Cannot restore the original sale cost to the product balance.");
      }
      if (restoredCost === undefined && valueDeltaMinor !== null) {
        fallbackValues.push({
          productId, valueMinor: valueDeltaMinor.toString(),
          basis: manualCost === undefined ? "MOVING_WEIGHTED_AVERAGE" : "VERIFIED_ACTUAL",
        });
      }
      await tx.product.update({
        where: { id: productId },
        data: { stockQty: { increment: restoreQty } },
      });

      await tx.inventoryMovement.create({
        data: {
          productId,
          createdAt: new Date(),
          delta: restoreQty,
          valueDeltaMinor,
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
          ...(existingSale.order ? { orderId: existingSale.order.id, fullReturnConfirmed: true } : {}),
          voidedInShiftId,
          refundChannel,
          ...(fallbackValues.length ? { returnValuationFallback: fallbackValues } : {}),
        },
      },
    });

    return mapSaleToReceiptDTO(sale, items, payment, discounts);
  });
}

export async function getDashboardSummary(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  now = new Date(),
  features: DashboardFeatures = {},
): Promise<DashboardSummaryDTO> {
  assertPermission(actor, "dashboard:view");

  const dateStr = getBangkokDateString(now);
  const { startUtc, endUtcExclusive } = getBangkokDayRange(dateStr);
  const shiftDateStr = (days: number): string => {
    const [year, month, day] = dateStr.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
  };
  const range30dStartUtc = getBangkokDayRange(shiftDateStr(-29)).startUtc;

  const [
    activity, activeProductsCount, totalProductsCount, lowStockRows,
    recentSales, todaySoldItems, orderCounts, batchCounts,
  ] = await Promise.all([
    prisma.$queryRaw<DashboardActivityRow[]>`
      WITH activity AS (
        SELECT ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok' AS occurred_at,
               "totalMinor", status::text AS kind
        FROM "Sale"
        WHERE "createdAt" >= ${range30dStartUtc} AND "createdAt" < ${endUtcExclusive}
        UNION ALL
        SELECT (COALESCE("refundConfirmedAt", "voidedAt") AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok',
               "totalMinor", 'REFUND'
        FROM "Sale"
        WHERE status = 'VOIDED'
          AND COALESCE("refundConfirmedAt", "voidedAt") >= ${startUtc}
          AND COALESCE("refundConfirmedAt", "voidedAt") < ${endUtcExclusive}
      )
      SELECT to_char(occurred_at, 'YYYY-MM-DD') AS day,
             EXTRACT(hour FROM occurred_at)::int AS hour,
             COALESCE(SUM("totalMinor") FILTER (WHERE kind <> 'REFUND'), 0) AS "salesMinor",
             COUNT(*) FILTER (WHERE kind <> 'REFUND') AS "salesCount",
             COALESCE(SUM("totalMinor") FILTER (WHERE kind = 'COMPLETED'), 0) AS "completedMinor",
             COUNT(*) FILTER (WHERE kind = 'COMPLETED') AS "completedCount",
             COALESCE(SUM("totalMinor") FILTER (WHERE kind = 'VOIDED'), 0) AS "voidedMinor",
             COUNT(*) FILTER (WHERE kind = 'VOIDED') AS "voidedCount",
             COALESCE(SUM("totalMinor") FILTER (WHERE kind = 'REFUND'), 0) AS "refundsMinor",
             COUNT(*) FILTER (WHERE kind = 'REFUND') AS "refundsCount"
      FROM activity
      GROUP BY 1, 2
    `,
    prisma.product.count({ where: { active: true } }),
    prisma.product.count(),
    prisma.$queryRaw<Array<DashboardLowStockProduct & { count: bigint }>>`
      ${activePhysicalStock}
      SELECT id, name, category, "imageUrl", "stockQty", "reservedQty",
             "availableQty", "lowStockThreshold", "unitName",
             COUNT(*) OVER () AS count
      FROM physical_stock
      WHERE "availableQty" <= "lowStockThreshold"
      ORDER BY "availableQty"::numeric / GREATEST(1, "lowStockThreshold"),
               "availableQty", name, id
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
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 6,
    }),
    prisma.saleItem.findMany({
      where: { sale: { createdAt: { gte: startUtc, lt: endUtcExclusive } } },
      select: {
        productId: true,
        nameSnapshot: true,
        qty: true,
        lineTotalMinor: true,
        netLineTotalMinor: true,
        product: { select: { categoryMaster: { select: { name: true } }, imageUrl: true } },
      },
    }),
    features.orders && hasPermission(actor, "orders:manage")
      ? prisma.$queryRaw<Array<{ drafts: bigint; confirmed: bigint; ready: bigint; unallocated: bigint }>>`
          SELECT COUNT(*) FILTER (WHERE o.status = 'PENDING') AS drafts,
                 COUNT(*) FILTER (WHERE o.status = 'CONFIRMED') AS confirmed,
                 COUNT(*) FILTER (WHERE o.status = 'READY') AS ready,
                 COUNT(*) FILTER (WHERE o.status = 'CONFIRMED' AND NOT EXISTS (
                   SELECT 1 FROM "StockReservation" r WHERE r."orderId" = o.id AND r.status = 'ACTIVE'
                 )) AS unallocated
          FROM "Order" o
          WHERE o.status IN ('PENDING', 'CONFIRMED', 'READY')
        `
      : null,
    features.production && hasPermission(actor, "production:manage")
      ? prisma.productionBatch.groupBy({
          by: ["status"], where: { status: { in: ["PLANNED", "IN_PROGRESS"] } },
          _count: { _all: true }, _sum: { plannedYield: true },
        })
      : null,
  ]);

  const hourlyMap = new Map<number, { totalMinor: number; ordersCount: number }>();
  const emptyDay = () => ({
    totalMinor: 0, ordersCount: 0, completedMinor: 0, completedCount: 0,
    voidedMinor: 0, voidedCount: 0, refundsMinor: 0, refundsCount: 0,
  });
  const dailyMap = new Map<string, ReturnType<typeof emptyDay>>();
  let minActiveHour = 8;
  let maxActiveHour = 18;

  for (const row of activity) {
    const day = dailyMap.get(row.day) ?? emptyDay();
    day.totalMinor += Number(row.salesMinor);
    day.ordersCount += Number(row.salesCount);
    day.completedMinor += Number(row.completedMinor);
    day.completedCount += Number(row.completedCount);
    day.voidedMinor += Number(row.voidedMinor);
    day.voidedCount += Number(row.voidedCount);
    day.refundsMinor += Number(row.refundsMinor);
    day.refundsCount += Number(row.refundsCount);
    dailyMap.set(row.day, day);

    if (row.day === dateStr && row.salesCount > 0) {
      minActiveHour = Math.min(minActiveHour, row.hour);
      maxActiveHour = Math.max(maxActiveHour, row.hour);
      hourlyMap.set(row.hour, { totalMinor: Number(row.salesMinor), ordersCount: Number(row.salesCount) });
    }
  }

  const hourlySalesToday = Array.from({ length: maxActiveHour - minActiveHour + 1 }, (_, i) => {
    const hour = minActiveHour + i;
    const label = String(hour).padStart(2, "0") + ":00";
    return { key: label, label, ...(hourlyMap.get(hour) ?? { totalMinor: 0, ordersCount: 0 }) };
  });
  const shortThaiDateFmt = new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok", day: "numeric", month: "short",
  });
  const buildDailySeries = (days: number): DashboardChartPoint[] => Array.from({ length: days }, (_, i) => {
    const day = shiftDateStr(i - days + 1);
    const label = shortThaiDateFmt.format(new Date(day + "T12:00:00+07:00"));
    const entry = dailyMap.get(day);
    return { key: day, label, totalMinor: entry?.totalMinor ?? 0, ordersCount: entry?.ordersCount ?? 0 };
  });

  const topProductMap = new Map<string, DashboardTopProduct>();
  for (const item of todaySoldItems) {
    const existing = topProductMap.get(item.productId) ?? {
      productId: item.productId,
      name: item.nameSnapshot,
      category: item.product?.categoryMaster.name ?? "",
      imageUrl: item.product?.imageUrl ?? null,
      qtySold: 0,
      revenueMinor: 0,
    };
    existing.qtySold += item.qty;
    existing.revenueMinor += item.netLineTotalMinor ?? item.lineTotalMinor;
    topProductMap.set(item.productId, existing);
  }
  const topSellingProductsToday = [...topProductMap.values()]
    .sort((a, b) => b.qtySold - a.qtySold || b.revenueMinor - a.revenueMinor)
    .slice(0, 5);

  const lowStockProducts: DashboardLowStockProduct[] = lowStockRows.map(
    ({ id, name, category, imageUrl, stockQty, reservedQty, availableQty, lowStockThreshold, unitName }) =>
      ({ id, name, category, imageUrl, stockQty, reservedQty, availableQty, lowStockThreshold, unitName }),
  );
  const today = dailyMap.get(dateStr) ?? emptyDay();
  const yesterday = dailyMap.get(shiftDateStr(-1)) ?? emptyDay();
  const openOrders = orderCounts?.[0];
  const planned = batchCounts?.find(row => row.status === "PLANNED");
  const inProgress = batchCounts?.find(row => row.status === "IN_PROGRESS");

  return {
    dateStr,
    todaySalesMinor: today.totalMinor,
    todaySalesCount: today.ordersCount,
    todayRefundsMinor: today.refundsMinor,
    todayRefundsCount: today.refundsCount,
    todayNetMinor: today.totalMinor - today.refundsMinor,
    yesterdaySalesMinor: yesterday.totalMinor,
    yesterdaySalesCount: yesterday.ordersCount,
    todayCompletedSalesMinor: today.completedMinor,
    todayCompletedOrdersCount: today.completedCount,
    todayVoidedSalesMinor: today.voidedMinor,
    todayVoidedOrdersCount: today.voidedCount,
    yesterdayCompletedSalesMinor: yesterday.completedMinor,
    yesterdayCompletedOrdersCount: yesterday.completedCount,
    yesterdayVoidedOrdersCount: yesterday.voidedCount,
    activeProductsCount,
    totalProductsCount,
    lowStockProductsCount: Number(lowStockRows[0]?.count ?? 0),
    hourlySalesToday,
    dailySales7d: buildDailySeries(7),
    dailySales30d: buildDailySeries(30),
    topSellingProductsToday,
    lowStockProducts,
    operations: {
      orders: openOrders ? {
        drafts: Number(openOrders.drafts), confirmed: Number(openOrders.confirmed),
        ready: Number(openOrders.ready), unallocated: Number(openOrders.unallocated),
      } : null,
      production: batchCounts ? {
        plannedBatches: planned?._count._all ?? 0,
        activeBatches: inProgress?._count._all ?? 0,
        plannedUnits: planned?._sum.plannedYield ?? 0,
        activePlannedUnits: inProgress?._sum.plannedYield ?? 0,
      } : null,
    },
    recentSales: recentSales.map((sale) => ({
      id: sale.id,
      invoiceNo: sale.invoiceNo,
      cashierName: sale.cashierNameSnapshot,
      status: sale.status,
      totalMinor: sale.totalMinor,
      createdAt: sale.createdAt.toISOString(),
    })),
  };
}
