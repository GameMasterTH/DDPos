import ProductsClient from "@/components/products/ProductsClient";
import { requireRole } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { listProducts } from "@/modules/products/service";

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

  const search = typeof params.search === "string" ? params.search.trim() : "";
  const activeFilter: "all" | "active" | "inactive" =
    params.status === "active" || params.status === "inactive"
      ? params.status
      : "all";
  const parsedPage = Number.parseInt(params.page ?? "1", 10);
  const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const data = await listProducts(db, session.user, {
    search,
    activeFilter,
    page,
    pageSize: 20,
  });

  return (
    <ProductsClient
      initialData={data}
      initialSearch={search}
      initialActiveFilter={activeFilter}
    />
  );
}
