import ProductionClient from "@/components/production/ProductionClient";
import OpeningValuation from "@/components/products/OpeningValuation";
import { activationId } from "@/modules/costing/valuation";
import { requireRole } from "@/lib/server/auth";
import { assertProductionEnabled } from "@/lib/server/bakery";
import { db } from "@/lib/server/db";
import { getProductionWorkspace } from "@/modules/production/queries";

export default async function ProductionPage({ searchParams }: {
  searchParams: Promise<{ page?: string | string[]; batch?: string | string[] }>;
}) {
  const { user } = await requireRole("MANAGER");
  assertProductionEnabled();
  const { page: rawPage, batch } = await searchParams;
  const parsedPage = typeof rawPage === "string" ? Number(rawPage) : 1;
  const page = Number.isInteger(parsedPage) && parsedPage > 0 && parsedPage <= 100_000 ? parsedPage : 1;
  const requestedId = typeof batch === "string" ? batch.trim() : "";
  const batchId = requestedId && requestedId.length <= 128 ? requestedId : undefined;
  const workspace = await getProductionWorkspace(db, user, { page, batchId });

  const active = await db.valuationActivation.findUnique({ where: { id: activationId }, select: { effectiveAt: true } });
  const products = active ? [] : await db.product.findMany({
    where: { isBundle: false }, orderBy: { sku: "asc" },
    select: { id: true, sku: true, name: true, stockQty: true },
  });
  return <>
    {active ? <p className="p-3 text-sm">เริ่มเก็บต้นทุนขาย {active.effectiveAt.toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}</p>
      : <OpeningValuation products={products} />}
    <ProductionClient workspace={workspace} page={page} invalidBatch={Boolean(batchId && !workspace.batch)} />
  </>;
}
