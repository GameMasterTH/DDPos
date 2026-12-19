import PromotionsClient from "@/components/promotions/PromotionsClient";
import { requireRole } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { listActiveProductsForPos } from "@/modules/products/service";
import {
  listBundleProducts,
  listPromotions,
} from "@/modules/promotions/service";

export default async function PromotionsPage() {
  const session = await requireRole("MANAGER");

  const [promotions, bundleProducts, products] = await Promise.all([
    listPromotions(db, session.user),
    listBundleProducts(db, session.user),
    listActiveProductsForPos(db, session.user),
  ]);

  return (
    <PromotionsClient
      promotions={promotions}
      bundleProducts={bundleProducts}
      products={products.map((p) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        priceMinor: p.priceMinor,
        stockQty: p.stockQty,
      }))}
    />
  );
}
