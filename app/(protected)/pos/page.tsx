import PosClient from "@/components/pos/PosClient";
import { requireAuth } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { listActiveProductsForPos } from "@/modules/products/service";

export default async function PosPage() {
  const session = await requireAuth();
  const products = await listActiveProductsForPos(db, session.user);

  return (
    <PosClient
      initialProducts={products.map((p) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        priceMinor: p.priceMinor,
        stockQty: p.stockQty,
      }))}
      cashierName={session.user.username}
    />
  );
}
