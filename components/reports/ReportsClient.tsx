"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download } from "lucide-react";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb } from "@/lib/currency";
import type {
  OutOfShiftRefundReportDTO,
  SalesReportDTO,
} from "@/modules/reports/service";

interface ReportsClientProps {
  report: SalesReportDTO;
  outOfShiftRefunds: OutOfShiftRefundReportDTO;
}

export default function ReportsClient({
  report,
  outOfShiftRefunds,
}: ReportsClientProps) {
  const router = useRouter();
  const [fromDate, setFromDate] = useState(report.fromDate);
  const [toDate, setToDate] = useState(report.toDate);
  const [rangeError, setRangeError] = useState<string | null>(null);

  const handleApplyRange = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromDate || !toDate) {
      setRangeError("Please select both a start date and an end date.");
      return;
    }
    if (fromDate > toDate) {
      setRangeError("Start date cannot be after end date.");
      return;
    }
    setRangeError(null);
    const params = new URLSearchParams({ from: fromDate, to: toDate });
    router.push(`/reports?${params.toString()}`);
  };

  const formatDateTime = (iso: string) =>
    new Date(iso).toLocaleString(DEFAULT_LOCALE, {
      timeZone: DEFAULT_TIMEZONE,
    });

  const exportUrl = `/api/reports/export?from=${encodeURIComponent(report.fromDate)}&to=${encodeURIComponent(report.toDate)}`;
  const refundExportUrl = `/api/reports/export?type=out-of-shift-refunds&from=${encodeURIComponent(outOfShiftRefunds.fromDate)}&to=${encodeURIComponent(outOfShiftRefunds.toDate)}`;

  return (
    <div className="p-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-5xl font-bold">Sales Reports</h1>
          <p className="text-gray-500 mt-2">
            Sales-date report grouped in {DEFAULT_TIMEZONE} ({report.fromDate}{" "}
            to {report.toDate}) · distinct from refund-date cash drawer flow ·
            Schema v{report.schemaVersion}
          </p>
        </div>

        <a
          href={exportUrl}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-700 transition self-start md:self-auto">
          <Download size={16} />
          <span>Export CSV</span>
        </a>
      </div>

      {/* Date Range Filter */}
      <form
        onSubmit={handleApplyRange}
        className="rounded-xl border bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="flex-1 sm:max-w-[200px]">
            <label
              htmlFor="report-from"
              className="block text-sm font-medium text-gray-700 mb-1">
              From
            </label>
            <input
              id="report-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#793E25] focus:outline-none focus:ring-1 focus:ring-[#793E25]/30"
            />
          </div>

          <div className="flex-1 sm:max-w-[200px]">
            <label
              htmlFor="report-to"
              className="block text-sm font-medium text-gray-700 mb-1">
              To
            </label>
            <input
              id="report-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#793E25] focus:outline-none focus:ring-1 focus:ring-[#793E25]/30"
            />
          </div>

          <button
            type="submit"
            className="rounded-lg bg-[#793E25] px-5 py-2 text-sm font-medium text-white hover:bg-[#65321E] transition cursor-pointer">
            Apply Range
          </button>
        </div>

        {rangeError && (
          <p className="mt-3 text-sm text-red-600">{rangeError}</p>
        )}
      </form>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-xl border bg-white p-6 shadow-sm">
          <p className="text-sm font-medium text-gray-500">Gross Sales</p>
          <p className="mt-2 text-3xl font-bold text-gray-900">
            {formatThb(report.summary.grossSalesMinor)}
          </p>
          <p className="mt-1 text-xs text-gray-500">
            All recorded sales before voids
          </p>
        </div>

        <div className="rounded-xl border bg-white p-6 shadow-sm">
          <p className="text-sm font-medium text-gray-500">
            Net / Completed Sales
          </p>
          <p className="mt-2 text-3xl font-bold text-emerald-600">
            {formatThb(report.summary.netSalesMinor)}
          </p>
          <p className="mt-1 text-xs text-gray-500">
            {report.summary.completedCount} completed{" "}
            {report.summary.completedCount === 1 ? "order" : "orders"} (
            {formatThb(report.summary.completedSalesMinor)})
          </p>
          {report.summary.completedDiscountMinor > 0 && (
            <p className="mt-1 text-xs text-gray-500">
              Gross: {formatThb(report.summary.completedGrossMinor)} · Discount:
              -{formatThb(report.summary.completedDiscountMinor)}
            </p>
          )}
        </div>

        <div className="rounded-xl border bg-white p-6 shadow-sm">
          <p className="text-sm font-medium text-gray-500">Voided Sales</p>
          <p className="mt-2 text-3xl font-bold text-red-600">
            {formatThb(report.summary.voidedSalesMinor)}
          </p>
          <p className="mt-1 text-xs text-gray-500">
            {report.summary.voidedCount} voided{" "}
            {report.summary.voidedCount === 1 ? "order" : "orders"}
          </p>
        </div>
      </div>

      {/* 1. Daily Breakdown */}
      <section className="rounded-xl border bg-white shadow-sm overflow-hidden">
        <div className="border-b px-6 py-4">
          <h2 className="text-lg font-semibold text-gray-900">
            Daily Breakdown
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-gray-600 border-b">
              <tr>
                <th className="px-6 py-3 font-medium">Date</th>
                <th className="px-6 py-3 font-medium text-right">
                  Completed Orders
                </th>
                <th className="px-6 py-3 font-medium text-right">
                  Completed Sales
                </th>
                <th className="px-6 py-3 font-medium text-right">
                  Voided Orders
                </th>
                <th className="px-6 py-3 font-medium text-right">
                  Voided Sales
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {report.byDay.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-6 py-8 text-center text-gray-500">
                    No daily sales data found for this date range.
                  </td>
                </tr>
              ) : (
                report.byDay.map((row) => (
                  <tr key={row.date} className="hover:bg-gray-50">
                    <td className="px-6 py-3 font-medium text-gray-900">
                      {row.date}
                    </td>
                    <td className="px-6 py-3 text-right">
                      {row.completedCount}
                    </td>
                    <td className="px-6 py-3 text-right font-medium text-emerald-700">
                      {formatThb(row.completedMinor)}
                    </td>
                    <td className="px-6 py-3 text-right">{row.voidedCount}</td>
                    <td className="px-6 py-3 text-right font-medium text-red-600">
                      {formatThb(row.voidedMinor)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 2. Top Products */}
      <section className="rounded-xl border bg-white shadow-sm overflow-hidden">
        <div className="border-b px-6 py-4">
          <h2 className="text-lg font-semibold text-gray-900">Top Products</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-gray-600 border-b">
              <tr>
                <th className="px-6 py-3 font-medium">SKU</th>
                <th className="px-6 py-3 font-medium">Product</th>
                <th className="px-6 py-3 font-medium text-right">Qty Sold</th>
                <th className="px-6 py-3 font-medium text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {report.byProduct.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-6 py-8 text-center text-gray-500">
                    No product sales found for this date range.
                  </td>
                </tr>
              ) : (
                report.byProduct.map((row) => (
                  <tr key={row.productId} className="hover:bg-gray-50">
                    <td className="px-6 py-3 font-mono text-xs text-gray-600">
                      {row.sku}
                    </td>
                    <td className="px-6 py-3 font-medium text-gray-900">
                      {row.name}
                    </td>
                    <td className="px-6 py-3 text-right">{row.qtySold}</td>
                    <td className="px-6 py-3 text-right font-medium">
                      {formatThb(row.revenueMinor)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. By Category */}
      <section className="rounded-xl border bg-white shadow-sm overflow-hidden">
        <div className="border-b px-6 py-4">
          <h2 className="text-lg font-semibold text-gray-900">By Category</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-gray-600 border-b">
              <tr>
                <th className="px-6 py-3 font-medium">Category</th>
                <th className="px-6 py-3 font-medium text-right">Qty Sold</th>
                <th className="px-6 py-3 font-medium text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {report.byCategory.length === 0 ? (
                <tr>
                  <td
                    colSpan={3}
                    className="px-6 py-8 text-center text-gray-500">
                    No category sales found for this date range.
                  </td>
                </tr>
              ) : (
                report.byCategory.map((row) => (
                  <tr key={row.category} className="hover:bg-gray-50">
                    <td className="px-6 py-3 font-medium text-gray-900">
                      {row.category}
                    </td>
                    <td className="px-6 py-3 text-right">{row.qtySold}</td>
                    <td className="px-6 py-3 text-right font-medium">
                      {formatThb(row.revenueMinor)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 4. By Cashier */}
      <section className="rounded-xl border bg-white shadow-sm overflow-hidden">
        <div className="border-b px-6 py-4">
          <h2 className="text-lg font-semibold text-gray-900">By Cashier</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-gray-600 border-b">
              <tr>
                <th className="px-6 py-3 font-medium">Cashier</th>
                <th className="px-6 py-3 font-medium text-right">
                  Completed Orders
                </th>
                <th className="px-6 py-3 font-medium text-right">
                  Completed Sales
                </th>
                <th className="px-6 py-3 font-medium text-right">
                  Voided Orders
                </th>
                <th className="px-6 py-3 font-medium text-right">
                  Voided Sales
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {report.byCashier.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-6 py-8 text-center text-gray-500">
                    No cashier sales found for this date range.
                  </td>
                </tr>
              ) : (
                report.byCashier.map((row) => (
                  <tr key={row.cashierId} className="hover:bg-gray-50">
                    <td className="px-6 py-3 font-medium text-gray-900">
                      {row.cashierName}
                    </td>
                    <td className="px-6 py-3 text-right">
                      {row.completedCount}
                    </td>
                    <td className="px-6 py-3 text-right font-medium text-emerald-700">
                      {formatThb(row.completedMinor)}
                    </td>
                    <td className="px-6 py-3 text-right">{row.voidedCount}</td>
                    <td className="px-6 py-3 text-right font-medium text-red-600">
                      {formatThb(row.voidedMinor)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 5. By Shift */}
      <section className="rounded-xl border bg-white shadow-sm overflow-hidden">
        <div className="border-b px-6 py-4">
          <h2 className="text-lg font-semibold text-gray-900">By Shift</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-gray-600 border-b">
              <tr>
                <th className="px-6 py-3 font-medium">Cashier</th>
                <th className="px-6 py-3 font-medium">Status</th>
                <th className="px-6 py-3 font-medium">Opened At</th>
                <th className="px-6 py-3 font-medium text-right">
                  Completed Orders
                </th>
                <th className="px-6 py-3 font-medium text-right">
                  Completed Sales
                </th>
                <th className="px-6 py-3 font-medium text-right">
                  Voided Orders
                </th>
                <th className="px-6 py-3 font-medium text-right">
                  Voided Sales
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {report.byShift.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-6 py-8 text-center text-gray-500">
                    No shift sales found for this date range.
                  </td>
                </tr>
              ) : (
                report.byShift.map((row) => (
                  <tr key={row.shiftId} className="hover:bg-gray-50">
                    <td className="px-6 py-3 font-medium text-gray-900">
                      {row.cashierName}
                    </td>
                    <td className="px-6 py-3">
                      <span className="inline-flex rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700">
                        {row.status}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-gray-600">
                      {formatDateTime(row.openedAt)}
                    </td>
                    <td className="px-6 py-3 text-right">
                      {row.completedCount}
                    </td>
                    <td className="px-6 py-3 text-right font-medium text-emerald-700">
                      {formatThb(row.completedMinor)}
                    </td>
                    <td className="px-6 py-3 text-right">{row.voidedCount}</td>
                    <td className="px-6 py-3 text-right font-medium text-red-600">
                      {formatThb(row.voidedMinor)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 6. Out-of-Shift Refund Reconciliation (Refund Date) */}
      <section className="rounded-xl border border-amber-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-amber-200 bg-amber-50/60 px-6 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">
              Out-of-Shift Refund Reconciliation (Refund Date)
            </h2>
            <p className="text-xs text-gray-600 mt-0.5">
              Manager cash reserve refunds executed without an open shift ·
              grouped by refund date ({outOfShiftRefunds.timezone}), distinct
              from sales-date revenue above.
            </p>
          </div>
          <a
            href={refundExportUrl}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-xs font-medium text-amber-900 hover:bg-amber-50 transition self-start sm:self-auto">
            <Download size={14} />
            <span>Export Refunds CSV</span>
          </a>
        </div>

        <div className="grid grid-cols-1 gap-4 px-6 py-4 sm:grid-cols-3 border-b bg-gray-50/40">
          <div>
            <p className="text-xs font-medium text-gray-500">
              Total Out-of-Shift Refunds
            </p>
            <p className="mt-1 text-xl font-bold text-gray-900">
              {formatThb(outOfShiftRefunds.summary.totalRefundMinor)}
            </p>
            <p className="text-xs text-gray-500">
              {outOfShiftRefunds.summary.count}{" "}
              {outOfShiftRefunds.summary.count === 1 ? "refund" : "refunds"}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-gray-500">
              Manager Cash Reserve
            </p>
            <p className="mt-1 text-xl font-bold text-amber-700">
              {formatThb(outOfShiftRefunds.summary.managerReserveMinor)}
            </p>
            <p className="text-xs text-gray-500">
              {outOfShiftRefunds.summary.managerReserveCount} attributed
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-gray-500">
              Legacy / Unknown Source
            </p>
            <p className="mt-1 text-xl font-bold text-gray-600">
              {formatThb(outOfShiftRefunds.summary.legacyUnknownMinor)}
            </p>
            <p className="text-xs text-gray-500">
              {outOfShiftRefunds.summary.legacyUnknownCount} unattributed
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-gray-600 border-b">
              <tr>
                <th className="px-6 py-3 font-medium">Invoice</th>
                <th className="px-6 py-3 font-medium">Refunded At</th>
                <th className="px-6 py-3 font-medium">Sold At</th>
                <th className="px-6 py-3 font-medium">Manager</th>
                <th className="px-6 py-3 font-medium">Channel</th>
                <th className="px-6 py-3 font-medium">Reason</th>
                <th className="px-6 py-3 font-medium text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {outOfShiftRefunds.items.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-6 py-8 text-center text-gray-500">
                    No out-of-shift refunds recorded for this refund date range.
                  </td>
                </tr>
              ) : (
                outOfShiftRefunds.items.map((item) => (
                  <tr key={item.saleId} className="hover:bg-gray-50">
                    <td className="px-6 py-3 font-mono text-xs text-gray-800">
                      {item.invoiceNo}
                    </td>
                    <td className="px-6 py-3 text-gray-700">
                      {formatDateTime(item.refundedAt)}
                    </td>
                    <td className="px-6 py-3 text-gray-500">
                      {formatDateTime(item.soldAt)}
                    </td>
                    <td className="px-6 py-3 font-medium text-gray-900">
                      {item.actorUsername}
                    </td>
                    <td className="px-6 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          item.channel === "OUT_OF_SHIFT_MANAGER"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-gray-100 text-gray-700"
                        }`}>
                        {item.channel === "OUT_OF_SHIFT_MANAGER"
                          ? "Manager Reserve"
                          : "Legacy / Unknown"}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-gray-600">
                      {item.reason || "—"}
                    </td>
                    <td className="px-6 py-3 text-right font-medium text-red-600">
                      {formatThb(item.amountMinor)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-xs text-gray-400">
        All dates and timestamps are reported in {DEFAULT_TIMEZONE} timezone.
        Report schema version: {report.schemaVersion}.
      </p>
    </div>
  );
}
