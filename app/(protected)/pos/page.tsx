import PosClient from "@/components/pos/PosClient";
import { requireAuth } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { listActiveProductsForPos } from "@/modules/products/service";
import { listActivePromotionsForPos } from "@/modules/promotions/service";
import { getCurrentOpenShift } from "@/modules/shifts/service";

export default async function PosPage() {
  const session = await requireAuth();
  const [products, openShift, activePromotions, settings] = await Promise.all([
    listActiveProductsForPos(db, session.user),
    getCurrentOpenShift(db, session.user),
    listActivePromotionsForPos(db, session.user),
    db.storeSettings.findUnique({
      where: { id: "default" },
      select: { storeName: true },
    }),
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
        imageUrl: p.imageUrl ?? null,
        isBundle: p.isBundle,
      }))}
      cashierName={session.user.username}
      storeName={settings?.storeName?.trim() || "Marvelle POS"}
      openShift={openShift}
      userRole={session.user.role}
      activePromotions={activePromotions}
    />
  );
}
