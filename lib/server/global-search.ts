import "server-only";

import { navigation } from "@/components/layout/navigation";
import { listProducts } from "@/modules/products/service";
import { listSales } from "@/modules/sales/queries";
import { hasPermission } from "./authorization";
import { db } from "./db";
import { getAvailableFeatures } from "./navigation";
import type { AuthUser } from "./session";

export async function globalSearch(user: AuthUser, query: string) {
  const term = query.toLowerCase();
  const menu = (["home", ...getAvailableFeatures(user)] as const)
    .map((destination) => navigation[destination])
    .filter(({ label, href }) => label.toLowerCase().includes(term) || href.slice(1).includes(term))
    .map(({ label, href }) => ({ label, href }));
  const canManageProducts = hasPermission(user, "products:manage");
  const [products, sales] = await Promise.all([
    hasPermission(user, "products:read") ? listProducts(db, user, {
      search: query, activeFilter: canManageProducts ? "all" : "active", pageSize: 5,
    }) : null,
    hasPermission(user, "transactions:view_own") ? listSales(db, user, { invoice: query, pageSize: 5 }) : null,
  ]);

  return {
    menu,
    products: products?.items.map(({ id, name, sku }) => ({
      id, label: name, detail: sku,
      href: `${canManageProducts ? "/products" : "/pos"}?${new URLSearchParams({ search: sku })}`,
    })) ?? [],
    sales: sales?.items.map(({ id, invoiceNo }) => ({
      id, label: invoiceNo, href: `/transactions?${new URLSearchParams({ invoice: invoiceNo })}`,
    })) ?? [],
  };
}

export type GlobalSearchResults = Awaited<ReturnType<typeof globalSearch>>;
