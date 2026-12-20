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

export interface DashboardSummaryDTO {
  dateStr: string;
  todayCompletedSalesMinor: number;
  todayCompletedOrdersCount: number;
  todayVoidedSalesMinor: number;
  todayVoidedOrdersCount: number;
  activeProductsCount: number;
  totalProductsCount: number;
  lowStockProductsCount: number;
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

  const { dateStr, startUtc, endUtcExclusive } = getBangkokDayRange(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Bangkok",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now),
  );

  const todayWhere: Prisma.SaleWhereInput = {
    createdAt: {
      gte: startUtc,
      lt: endUtcExclusive,
    },
  };

  const [
    completedAgg,
    voidedAgg,
    activeProductsCount,
    totalProductsCount,
    lowStockRows,
    recentSales,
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
    prisma.product.count({ where: { active: true } }),
    prisma.product.count(),
    prisma.$queryRaw<Array<{ count: bigint | number }>>`
      SELECT COUNT(*)::bigint AS count
      FROM "Product"
      WHERE "active" = true AND "stockQty" <= "lowStockThreshold"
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
      take: 5,
    }),
  ]);

  const lowStockProductsCount = Number(lowStockRows[0]?.count ?? 0);

  return {
    dateStr,
    todayCompletedSalesMinor: completedAgg._sum.totalMinor ?? 0,
    todayCompletedOrdersCount: completedAgg._count.id,
    todayVoidedSalesMinor: voidedAgg._sum.totalMinor ?? 0,
    todayVoidedOrdersCount: voidedAgg._count.id,
    activeProductsCount,
    totalProductsCount,
    lowStockProductsCount,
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
