import OrdersClient from "@/components/orders/OrdersClient";
import { requireAuth } from "@/lib/server/auth";
import { hasPermission } from "@/lib/server/authorization";
import { assertOrdersEnabled, reservationsEnabled } from "@/lib/server/bakery";
import { db } from "@/lib/server/db";
import { getOrdersWorkspace } from "@/modules/orders/queries";

export default async function OrdersPage({ searchParams }: {
  searchParams: Promise<{ page?: string | string[]; order?: string | string[]; q?: string | string[] }>;
}) {
  const { user } = await requireAuth();
  assertOrdersEnabled();
  const { page: rawPage, order, q } = await searchParams;
  const parsedPage = typeof rawPage === "string" ? Number(rawPage) : 1;
  const page = Number.isInteger(parsedPage) && parsedPage > 0 && parsedPage <= 100_000 ? parsedPage : 1;
  const orderId = typeof order === "string" && order.trim().length <= 128 ? order.trim() || undefined : undefined;
  const orderNo = typeof q === "string" ? q.trim().slice(0, 64) : "";
  const workspace = await getOrdersWorkspace(db, user, { page, orderId, orderNo });
  return <OrdersClient
    workspace={workspace}
    page={page}
    orderNo={orderNo}
    canCancel={hasPermission(user, "orders:cancel")}
    canReserve={reservationsEnabled()}
    invalidSelection={Boolean(orderId && !workspace.selected)}
  />;
}
