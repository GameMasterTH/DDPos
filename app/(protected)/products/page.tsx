import { listCategories } from "@/modules/categories/service";
import { activationId } from "@/modules/costing/valuation";
import ProductsClient from "@/components/products/ProductsClient";
import { requireRole } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import {
  listConversionRules,
  listStockConversions,
} from "@/modules/inventory/conversion";
import {
  listActiveProductsForPos,
  listProducts,
} from "@/modules/products/service";

interface ProductsPageProps {
  searchParams: Promise<{
    search?: string;
    status?: string;
    page?: string;
  }>;
}

export default async function ProductsPage({ searchParams }: ProductsPageProps) {
  const session = await requireRole("MANAGER");
  const params = await searchParams;

  const search = typeof params.search === "string" ? params.search.trim().slice(0, 100) : "";
  const activeFilter: "all" | "active" | "inactive" =
    params.status === "active" || params.status === "inactive"
      ? params.status
      : "all";
  const parsedPage = Number.parseInt(params.page ?? "1", 10);
  const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const [data, conversionRules, stockConversions, allActiveProducts, categories] =
    await Promise.all([
      listProducts(db, session.user, {
        search,
        activeFilter,
        page,
        pageSize: 20,
      }),
      listConversionRules(db, session.user),
      listStockConversions(db, session.user, 20),
      listActiveProductsForPos(db, session.user),
      listCategories(db, session.user),
    ]);

  return (
    <ProductsClient
      valued={Boolean(await db.valuationActivation.findUnique({ where: { id: activationId }, select: { id: true } }))}
      categories={categories}
      initialData={data}
      initialSearch={search}
      initialActiveFilter={activeFilter}
      conversionRules={conversionRules}
      stockConversions={stockConversions}
      allActiveProducts={allActiveProducts}
    />
  );
}
