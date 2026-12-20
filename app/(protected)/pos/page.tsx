import PosClient from "@/components/pos/PosClient";
import { requireAuth } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { listActiveProductsForPos } from "@/modules/products/service";
import { listActivePromotionsForPos } from "@/modules/promotions/service";
import { getCurrentOpenShift } from "@/modules/shifts/service";

export default async function PosPage() {
  const session = await requireAuth();
  const [products, openShift, activePromotions] = await Promise.all([
    listActiveProductsForPos(db, session.user),
    getCurrentOpenShift(db, session.user),
    listActivePromotionsForPos(db, session.user),
  ]);

  return (
    <PosClient
      initialProducts={products.map((p) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        priceMinor: p.priceMinor,
        stockQty: p.stockQty,
        unitName: p.unitName,
        lowStockThreshold: p.lowStockThreshold,
        isBundle: p.isBundle,
      }))}
      cashierName={session.user.username}
      openShift={openShift}
      userRole={session.user.role}
      activePromotions={activePromotions}
    />
  );
}
