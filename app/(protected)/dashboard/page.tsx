import Link from "next/link";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb } from "@/lib/currency";
import { requireRole } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { getDashboardSummary } from "@/modules/sales/queries";

export default async function DashboardPage() {
  const session = await requireRole("MANAGER");
  const summary = await getDashboardSummary(db, session.user);

  const formatDateTime = (iso: string) =>
    new Date(iso).toLocaleString(DEFAULT_LOCALE, {
      timeZone: DEFAULT_TIMEZONE,
    });

  return (
    <div className="p-8">
      {/* Header */}
      <h1 className="text-5xl font-bold mb-8">Dashboard</h1>

      {/* Welcome Banner */}
      <div className="bg-white rounded-xl shadow p-6 mb-8">
        <h2 className="text-2xl font-semibold">
          Welcome to Marvelle POS, {session.user.username}
        </h2>

        <p className="text-gray-500 mt-2">
          Live sales summary for <strong>{summary.dateStr}</strong>{" "}
          (Asia/Bangkok). Completed cash revenue and voided sales are tracked
          separately.
        </p>
      </div>

      {/* Real Statistics (QRIS card intentionally omitted until implemented) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6 mb-8">
        {/* Net Sales Today */}
        <div className="bg-blue-500 text-white rounded-xl shadow p-6">
          <p className="text-sm opacity-80">Net Sales Today (Completed)</p>
          <h2 className="text-3xl font-bold mt-2">
            {formatThb(summary.todayCompletedSalesMinor)}
          </h2>
        </div>

        {/* Completed Orders */}
        <div className="bg-green-500 text-white rounded-xl shadow p-6">
          <p className="text-sm opacity-80">Completed Orders Today</p>
          <h2 className="text-4xl font-bold mt-2">
            {summary.todayCompletedOrdersCount}
          </h2>
        </div>

        {/* Active Products */}
        <div className="bg-orange-500 text-white rounded-xl shadow p-6">
          <p className="text-sm opacity-80">Active Products</p>
          <h2 className="text-4xl font-bold mt-2">
            {summary.activeProductsCount}
          </h2>
          <p className="text-xs opacity-90 mt-1">
            {summary.totalProductsCount} total · {summary.lowStockProductsCount}{" "}
            low stock (≤ 5)
          </p>
        </div>

        {/* Voided Today */}
        <div className="bg-rose-600 text-white rounded-xl shadow p-6">
          <p className="text-sm opacity-80">Voided Today</p>
          <h2 className="text-3xl font-bold mt-2">
            {formatThb(summary.todayVoidedSalesMinor)}
          </h2>
          <p className="text-xs opacity-90 mt-1">
            {summary.todayVoidedOrdersCount} voided order(s)
          </p>
        </div>
      </div>

      {/* Recent Transactions */}
      <div className="bg-white rounded-xl shadow p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-semibold">Recent Transactions</h2>
          <Link
            href="/transactions"
            className="text-sm text-blue-600 hover:underline">
            View all →
          </Link>
        </div>

        {summary.recentSales.length === 0 ? (
          <p className="text-gray-500 text-sm">No transactions recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-gray-600">
                  <th className="py-2 pr-4">Invoice</th>
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Cashier</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {summary.recentSales.map((sale) => (
                  <tr key={sale.id} className="border-b last:border-b-0">
                    <td className="py-2.5 pr-4 font-mono text-xs">
                      {sale.invoiceNo}
                    </td>
                    <td className="py-2.5 pr-4 whitespace-nowrap">
                      {formatDateTime(sale.createdAt)}
                    </td>
                    <td className="py-2.5 pr-4">{sale.cashierName}</td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${
                          sale.status === "COMPLETED"
                            ? "bg-green-100 text-green-800"
                            : "bg-red-100 text-red-700"
                        }`}>
                        {sale.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-right font-semibold">
                      {formatThb(sale.totalMinor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
