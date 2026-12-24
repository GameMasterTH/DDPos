import ReceivingClient from "@/components/receiving/ReceivingClient";
import { requireRole } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { listActiveProductsForPos } from "@/modules/products/service";
import {
  listLowStockReorderProducts,
  listStockReceipts,
  listSuppliers,
} from "@/modules/suppliers/service";

export default async function ReceivingPage() {
  const session = await requireRole("MANAGER");

  const [suppliers, receipts, lowStockProducts, products] = await Promise.all([
    listSuppliers(db, session.user),
    listStockReceipts(db, session.user),
    listLowStockReorderProducts(db, session.user),
    listActiveProductsForPos(db, session.user),
  ]);

  return (
    <ReceivingClient
      suppliers={suppliers}
      receipts={receipts}
      lowStockProducts={lowStockProducts}
      products={products.map((p) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        isBundle: p.isBundle,
        stockQty: p.onHandQty ?? p.stockQty,
        reservedQty: p.reservedQty ?? 0,
        availableQty: p.availableQty ?? p.stockQty,
      }))}
    />
  );
}
