import { Prisma } from "@/generated/prisma/client";

export async function readReservedQuantities(tx: Prisma.TransactionClient, productIds: string[]) {
  if (!productIds.length) return new Map<string, number>();
  const rows = await tx.stockReservation.groupBy({
    by: ["productId"],
    where: { productId: { in: productIds }, status: "ACTIVE" },
    _sum: { qty: true },
  });
  return new Map(rows.map(row => [row.productId, row._sum.qty ?? 0]));
}

// Reorder and alert thresholds apply to sellable stock before sorting and limiting.
// A single statement reads Product and the active holds on the same snapshot.
export const activePhysicalStock = Prisma.sql`
  WITH held AS (
    SELECT "productId", SUM(qty)::integer AS qty
    FROM "StockReservation"
    WHERE status = 'ACTIVE'
    GROUP BY "productId"
  ), physical_stock AS (
    SELECT p.id, p.sku, p.name, c.name AS category, p."imageUrl",
           p."stockQty", p."priceMinor", p."unitName", p."lowStockThreshold",
           COALESCE(h.qty, 0) AS "reservedQty",
           p."stockQty" - COALESCE(h.qty, 0) AS "availableQty"
    FROM "Product" p
    JOIN "Category" c ON c.id = p."categoryId"
    LEFT JOIN held h ON h."productId" = p.id
    WHERE p.active AND NOT p."isBundle"
  )
`;
