import TransactionsClient from "@/components/transactions/TransactionsClient";
import { requireAuth } from "@/lib/server/auth";
import { hasPermission } from "@/lib/server/authorization";
import { db } from "@/lib/server/db";
import { listSales } from "@/modules/sales/queries";

interface TransactionsPageProps {
  searchParams: Promise<{
    invoice?: string;
    status?: string;
    from?: string;
    to?: string;
    page?: string;
  }>;
}

export default async function TransactionsPage({
  searchParams,
}: TransactionsPageProps) {
  const session = await requireAuth();
  const params = await searchParams;

  const invoice =
    typeof params.invoice === "string" ? params.invoice.trim() : "";
  const status: "all" | "COMPLETED" | "VOIDED" =
    params.status === "COMPLETED" || params.status === "VOIDED"
      ? params.status
      : "all";
  const fromDate =
    typeof params.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.from)
      ? params.from
      : "";
  const toDate =
    typeof params.to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.to)
      ? params.to
      : "";
  const parsedPage = Number.parseInt(params.page ?? "1", 10);
  const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const data = await listSales(db, session.user, {
    invoice,
    status,
    fromDate,
    toDate,
    page,
    pageSize: 20,
  });

  const canVoid = hasPermission(session.user, "transactions:void");
  const isScopedToOwnSales = !hasPermission(
    session.user,
    "transactions:view_all",
  );

  return (
    <TransactionsClient
      initialData={data}
      initialInvoice={invoice}
      initialStatus={status}
      initialFromDate={fromDate}
      initialToDate={toDate}
      canVoid={canVoid}
      isScopedToOwnSales={isScopedToOwnSales}
    />
  );
}
