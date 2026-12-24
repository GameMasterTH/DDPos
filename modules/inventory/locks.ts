import type { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/server/errors";

type LockedProduct = {
  id: string;
  name: string;
  sku: string;
  isBundle: boolean;
  stockQty: number;
};

// Serialize stock and type changes in database order while allowing foreign-key reads.
export async function lockProducts(tx: Prisma.TransactionClient, ids: string[]) {
  return tx.$queryRaw<LockedProduct[]>`
    SELECT "id", "name", "sku", "isBundle", "stockQty"
    FROM "Product"
    WHERE "id" = ANY(${ids})
    ORDER BY "id" FOR NO KEY UPDATE
  `;
}

export async function lockPhysicalProducts(tx: Prisma.TransactionClient, ids: string[]) {
  const rows = await lockProducts(tx, ids);
  if (rows.length !== new Set(ids).size) {
    throw new AppError("NOT_FOUND", "Product not found.");
  }
  const bundle = rows.find((row) => row.isBundle);
  if (bundle) {
    throw new AppError("CONFLICT", `Cannot post physical stock to virtual bundle "${bundle.name}".`);
  }
  return rows;
}

// The Product locks must be acquired in an earlier statement. READ COMMITTED
// then sees any reservation committed by a writer that made this writer wait.
export async function availableStock(tx: Prisma.TransactionClient,
  products: { id: string; stockQty: number }[], excludingOrder?: string) {
  const held = await tx.stockReservation.groupBy({
    by: ["productId"],
    where: { productId: { in: products.map(p => p.id) }, status: "ACTIVE",
      ...(excludingOrder ? { orderId: { not: excludingOrder } } : {}) },
    _sum: { qty: true },
  });
  const quantities = new Map(held.map(row => [row.productId, row._sum.qty ?? 0]));
  return new Map(products.map(p => [p.id, p.stockQty - (quantities.get(p.id) ?? 0)]));
}
