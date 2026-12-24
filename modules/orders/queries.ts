import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { assertPermission } from "@/lib/server/authorization";
import type { AuthUser } from "@/lib/server/session";
import { getBangkokDateString } from "@/lib/time";
import { z } from "zod";

const PAGE_SIZE = 25;
const orderSummary = {
  id: true, orderNo: true, pickupAt: true, status: true, revision: true,
} satisfies Prisma.OrderSelect;

const quoteSchema = z.object({
  lines: z.array(z.object({
    productId: z.string(),
    skuSnapshot: z.string(),
    nameSnapshot: z.string(),
    unitNameSnapshot: z.string(),
    orderRevision: z.number().int().nonnegative().optional(),
    qty: z.number().int().positive(),
    unitPriceMinor: z.number().int().nonnegative(),
    bundleComponentsSnapshot: z.array(z.object({
      productId: z.string(),
      skuSnapshot: z.string(),
      nameSnapshot: z.string(),
      orderRevision: z.number().int().nonnegative().optional(),
      qty: z.number().int().positive(),
    })).optional(),
  })).min(1),
  pricing: z.object({
    grossTotalMinor: z.number().int().nonnegative(),
    discountTotalMinor: z.number().int().nonnegative(),
    netTotalMinor: z.number().int().nonnegative(),
  }),
});

const orderItems = {
  orderBy: [{ skuSnapshot: "asc" }, { id: "asc" }],
  select: {
    productId: true, qty: true, skuSnapshot: true, nameSnapshot: true,
    product: {
      select: {
        active: true, isBundle: true, sku: true, unitName: true, orderRevision: true,
        bundleComponents: {
          select: { qty: true, componentProduct: {
            select: { id: true, active: true, isBundle: true, sku: true, orderRevision: true },
          } },
          orderBy: { componentProductId: "asc" },
        },
      },
    },
  },
} satisfies Prisma.Order$itemsArgs;

function quoteMatchesCatalog(
  quote: z.output<typeof quoteSchema>,
  items: Prisma.OrderItemGetPayload<typeof orderItems>[],
) {
  if (items.length !== quote.lines.length) return false;
  const byId = new Map(quote.lines.map(line => [line.productId, line]));
  return items.every(({ productId, qty, product }) => {
    const quoted = byId.get(productId);
    if (!quoted || !product.active || product.sku !== quoted.skuSnapshot || qty !== quoted.qty ||
        product.unitName !== quoted.unitNameSnapshot || product.orderRevision !== (quoted.orderRevision ?? 0)) return false;
    const quotedParts = quoted.bundleComponentsSnapshot;
    if (!product.isBundle) return !quotedParts;
    if (!quotedParts?.length || quotedParts.length !== product.bundleComponents.length) return false;
    const byComponent = new Map(quotedParts.map(part => [part.productId, part]));
    return product.bundleComponents.every(({ qty: each, componentProduct }) => {
      const part = byComponent.get(componentProduct.id);
      return componentProduct.active && !componentProduct.isBundle &&
        part?.qty === qty * each && part.skuSnapshot === componentProduct.sku &&
        componentProduct.orderRevision === (part.orderRevision ?? 0);
    });
  });
}

export async function getOrdersWorkspace(prisma: PrismaClient, actor: AuthUser, {
  page, orderId, orderNo,
}: {
  page: number;
  orderId?: string;
  orderNo: string;
}) {
  assertPermission(actor, "orders:manage");
  return prisma.$transaction(async (tx) => {
    const where = orderNo ? { orderNo: { contains: orderNo, mode: "insensitive" as const } } : {};
    const rows = await tx.order.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE + 1,
      select: orderSummary,
    });
    const selectedId = orderId ?? rows[0]?.id;
    const selected = selectedId ? await tx.order.findUnique({
      where: { id: selectedId },
      select: {
        ...orderSummary,
        items: orderItems,
        quote: true,
        quoteExpiresAt: true,
        lateApprovedAt: true,
        saleId: true,
      },
    }) : null;
    // Keep all three reads on the same snapshot without fanning out relation queries.
    const reservations = selected ? await tx.stockReservation.findMany({
      where: { orderId: selected.id, status: "ACTIVE" },
      orderBy: { product: { sku: "asc" } },
      select: { productId: true, qty: true, product: { select: { sku: true, name: true } } },
    }) : [];
    const sale = selected?.saleId ? await tx.sale.findFirst({
      where: { id: selected.saleId, ...(actor.role === "MANAGER" ? {} : { cashierId: actor.id }) },
      select: { id: true, invoiceNo: true, status: true },
    }) : null;
    const openShift = selected ? await tx.shift.findFirst({
      where: { cashierId: actor.id, status: "OPEN" }, select: { id: true },
    }) : null;
    const now = new Date();
    const serialize = <T extends { pickupAt: Date }>(row: T) => ({ ...row, pickupAt: row.pickupAt.toISOString() });
    const parsedQuote = quoteSchema.safeParse(selected?.quote);
    const quote = parsedQuote.success ? parsedQuote.data : null;
    const ownReceipt = sale ? { id: sale.id, invoiceNo: sale.invoiceNo, voided: sale.status === "VOIDED" } : null;
    return {
      orders: rows.slice(0, PAGE_SIZE).map(serialize),
      selected: selected ? {
        id: selected.id, orderNo: selected.orderNo, pickupAt: selected.pickupAt.toISOString(),
        status: selected.status, revision: selected.revision, quote,
        quoteExpiresAt: selected.quoteExpiresAt?.toISOString() ?? null,
        quoteExpired: !!selected.quoteExpiresAt && selected.quoteExpiresAt <= now,
        catalogChanged: quote ? !quoteMatchesCatalog(quote, selected.items) : false,
        missedPickupDay: getBangkokDateString(selected.pickupAt) < getBangkokDateString(now),
        needsLateApproval: selected.pickupAt < now && (
          !selected.lateApprovedAt || getBangkokDateString(selected.lateApprovedAt) !== getBangkokDateString(now)
        ),
        reservations: reservations.map(({ product, ...reservation }) => ({
          ...reservation, ...product,
        })),
        items: selected.items.map(({ productId, qty, skuSnapshot, nameSnapshot }) => ({
          productId, qty, skuSnapshot, nameSnapshot,
        })),
        receipt: ownReceipt,
        hasOpenShift: !!openShift,
      } : null,
      hasNextPage: rows.length > PAGE_SIZE,
    };
  }, { isolationLevel: "RepeatableRead" });
}

export async function searchOrderProducts(prisma: PrismaClient, actor: AuthUser, raw: unknown) {
  assertPermission(actor, "orders:manage");
  if (typeof raw !== "string") return [];
  const term = raw.trim().slice(0, 120);
  if (!term) return [];
  return prisma.product.findMany({
    where: {
      active: true,
      OR: [
        { sku: { contains: term, mode: "insensitive" } },
        { name: { contains: term, mode: "insensitive" } },
      ],
    },
    orderBy: [{ sku: "asc" }, { id: "asc" }],
    take: PAGE_SIZE,
    select: { id: true, sku: true, name: true },
  });
}

export type OrdersWorkspace = Awaited<ReturnType<typeof getOrdersWorkspace>>;
export type OrderProduct = Awaited<ReturnType<typeof searchOrderProducts>>[number];
