"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import ReceiptModal from "@/components/pos/ReceiptModal";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb } from "@/lib/currency";
import {
  getSaleReceiptAction,
  voidSaleAction,
} from "@/modules/sales/actions";
import type { SaleListResult, SaleSummaryDTO } from "@/modules/sales/queries";
import type { ReceiptDTO } from "@/modules/sales/service";

interface TransactionsClientProps {
  initialData: SaleListResult;
  initialInvoice: string;
  initialStatus: "all" | "COMPLETED" | "VOIDED";
  initialFromDate: string;
  initialToDate: string;
  canVoid: boolean;
  isScopedToOwnSales: boolean;
}

export default function TransactionsClient({
  initialData,
  initialInvoice,
  initialStatus,
  initialFromDate,
  initialToDate,
  canVoid,
  isScopedToOwnSales,
}: TransactionsClientProps) {
  const router = useRouter();
  const [invoice, setInvoice] = useState(initialInvoice);
  const [status, setStatus] = useState<"all" | "COMPLETED" | "VOIDED">(
    initialStatus,
  );
  const [fromDate, setFromDate] = useState(initialFromDate);
  const [toDate, setToDate] = useState(initialToDate);

  const [receipt, setReceipt] = useState<ReceiptDTO | null>(null);
  const [voidTarget, setVoidTarget] = useState<SaleSummaryDTO | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [refundConfirmed, setRefundConfirmed] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const navigateWithFilters = (nextPage: number) => {
    const params = new URLSearchParams();
    if (invoice.trim()) params.set("invoice", invoice.trim());
    if (status !== "all") params.set("status", status);
    if (fromDate) params.set("from", fromDate);
    if (toDate) params.set("to", toDate);
    if (nextPage > 1) params.set("page", String(nextPage));
    const qs = params.toString();
    router.push(qs ? `/transactions?${qs}` : "/transactions");
  };

  const handleOpenReceipt = (saleId: string) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await getSaleReceiptAction(saleId);
      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }
      setReceipt(res.data);
    });
  };

  const handleConfirmVoid = (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    setFeedback(null);

    startTransition(async () => {
      const res = await voidSaleAction({
        saleId: voidTarget.id,
        reason: voidReason,
        refundConfirmed,
      });

      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }

      setVoidTarget(null);
      setVoidReason("");
      setRefundConfirmed(false);
      setFeedback({
        type: "success",
        text: `Voided invoice ${res.data.invoiceNo}. Stock has been reversed and cash refund recorded.`,
      });
      router.refresh();
    });
  };

  const formatDateTime = (iso: string) =>
    new Date(iso).toLocaleString(DEFAULT_LOCALE, {
      timeZone: DEFAULT_TIMEZONE,
    });

  return (
    <div className="p-8">
      <div className="mb-8">
        <h1 className="text-5xl font-bold">Transactions</h1>
        <p className="text-gray-500 mt-2">
          {isScopedToOwnSales
            ? "Your recorded sales history and receipt reprints (Asia/Bangkok)"
            : "Store sales history, receipt reprints, and audited void management (Asia/Bangkok)"}
        </p>
      </div>

      {feedback && (
        <div
          role="status"
          className={`mb-6 rounded-lg px-4 py-3 text-sm border ${
            feedback.type === "success"
              ? "bg-green-50 border-green-200 text-green-800"
              : "bg-red-50 border-red-200 text-red-700"
          }`}>
          {feedback.text}
        </div>
      )}

      {/* Summary bar reconciling with Dashboard */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
        <div className="bg-white rounded-xl shadow p-6">
          <p className="text-sm text-gray-500">
            Completed Sales (Filtered Range)
          </p>
          <div className="flex items-baseline justify-between mt-2">
            <h2 className="text-3xl font-bold text-[#793E25]">
              {formatThb(initialData.summary.completedTotalMinor)}
            </h2>
            <span className="text-sm text-gray-600">
              {initialData.summary.completedCount} orders
            </span>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow p-6">
          <p className="text-sm text-gray-500">
            Voided Sales (Excluded from Net Revenue)
          </p>
          <div className="flex items-baseline justify-between mt-2">
            <h2 className="text-3xl font-bold text-red-600">
              {formatThb(initialData.summary.voidedTotalMinor)}
            </h2>
            <span className="text-sm text-gray-600">
              {initialData.summary.voidedCount} voided
            </span>
          </div>
        </div>
      </div>

      {/* Filters */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          navigateWithFilters(1);
        }}
        className="bg-white rounded-xl shadow p-5 mb-8 grid grid-cols-1 md:grid-cols-5 gap-3">
        <input
          type="text"
          placeholder="Search invoice..."
          value={invoice}
          onChange={(e) => setInvoice(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-2.5 text-sm"
        />

        <select
          value={status}
          onChange={(e) =>
            setStatus(e.target.value as "all" | "COMPLETED" | "VOIDED")
          }
          className="border border-gray-300 rounded-lg px-3 py-2.5 text-sm bg-white">
          <option value="all">All Status</option>
          <option value="COMPLETED">Completed</option>
          <option value="VOIDED">Voided</option>
        </select>

        <input
          type="date"
          aria-label="From date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-2.5 text-sm"
        />

        <input
          type="date"
          aria-label="To date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-2.5 text-sm"
        />

        <button
          type="submit"
          disabled={isPending}
          className="bg-[#793E25] hover:bg-[#65321E] text-white rounded-lg px-4 py-2.5 text-sm font-medium cursor-pointer">
          Apply Filters
        </button>
      </form>

      {/* Transactions Table */}
      <div className="bg-white rounded-xl shadow overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-gray-600">
                <th className="p-4">Invoice</th>
                <th className="p-4">Date (Bangkok)</th>
                <th className="p-4">Cashier</th>
                <th className="p-4">Items</th>
                <th className="p-4">Total (THB)</th>
                <th className="p-4">Status</th>
                <th className="p-4">Actions</th>
              </tr>
            </thead>
            <tbody>
              {initialData.items.map((sale) => (
                <tr key={sale.id} className="border-b hover:bg-gray-50">
                  <td className="p-4 font-mono text-xs break-all">
                    {sale.invoiceNo}
                  </td>
                  <td className="p-4 whitespace-nowrap">
                    {formatDateTime(sale.createdAt)}
                  </td>
                  <td className="p-4">{sale.cashierName}</td>
                  <td className="p-4">{sale.itemCount}</td>
                  <td className="p-4 font-semibold">
                    {formatThb(sale.totalMinor)}
                  </td>
                  <td className="p-4">
                    <span
                      className={`inline-block px-2.5 py-0.5 rounded text-xs font-semibold ${
                        sale.status === "COMPLETED"
                          ? "bg-green-100 text-green-800"
                          : "bg-red-100 text-red-700"
                      }`}>
                      {sale.status}
                    </span>
                    {sale.status === "VOIDED" && (
                      <div className="text-xs text-gray-500 mt-1">
                        <p>Reason: {sale.voidReason}</p>
                        {sale.refundConfirmedAt && (
                          <p>
                            Cash refund recorded by{" "}
                            {sale.voidedByUsername ?? "manager"}
                          </p>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="p-4">
                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleOpenReceipt(sale.id)}
                        className="text-[#793E25] hover:underline cursor-pointer disabled:opacity-50">
                        Receipt / Reprint
                      </button>

                      {canVoid && sale.status === "COMPLETED" && (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => {
                            setFeedback(null);
                            setVoidTarget(sale);
                            setVoidReason("");
                            setRefundConfirmed(false);
                          }}
                          className="text-red-600 hover:underline cursor-pointer disabled:opacity-50">
                          Void
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {initialData.items.length === 0 && (
          <div className="p-10 text-center text-gray-500">
            No transactions match your filters.
          </div>
        )}

        {initialData.totalPages > 1 && (
          <div className="flex items-center justify-between px-5 py-4 border-t text-sm text-gray-600">
            <span>
              Page {initialData.page} of {initialData.totalPages} (
              {initialData.totalCount} records)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={initialData.page <= 1}
                onClick={() => navigateWithFilters(initialData.page - 1)}
                className="px-3 py-1.5 border rounded-lg disabled:opacity-40 cursor-pointer">
                Previous
              </button>
              <button
                type="button"
                disabled={initialData.page >= initialData.totalPages}
                onClick={() => navigateWithFilters(initialData.page + 1)}
                className="px-3 py-1.5 border rounded-lg disabled:opacity-40 cursor-pointer">
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Immutable Receipt Reprint Modal */}
      {receipt && (
        <ReceiptModal receipt={receipt} isReprint onClose={() => setReceipt(null)} />
      )}

      {/* Manager Void Confirmation Modal */}
      {voidTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6">
            <h2 className="text-2xl font-bold text-red-700 mb-2">Void Sale</h2>
            <p className="text-sm text-gray-600 mb-4">
              Invoice <strong className="font-mono">{voidTarget.invoiceNo}</strong>{" "}
              ({formatThb(voidTarget.totalMinor)}). Voiding reverses stock once
              and records an audit entry. This action cannot be undone.
            </p>

            <form onSubmit={handleConfirmVoid} className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1">
                  Void Reason (required)
                </label>
                <textarea
                  required
                  minLength={3}
                  rows={3}
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  disabled={isPending}
                  placeholder="e.g. Customer returned order before pickup"
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <label className="flex items-start gap-2.5 text-sm text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={refundConfirmed}
                  onChange={(e) => setRefundConfirmed(e.target.checked)}
                  disabled={isPending}
                  className="mt-1"
                />
                <span>
                  I confirm that the cash refund of{" "}
                  <strong>{formatThb(voidTarget.totalMinor)}</strong> has been
                  handed back to the customer (no automatic electronic refund is
                  performed).
                </span>
              </label>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setVoidTarget(null)}
                  className="px-4 py-2 rounded-lg border cursor-pointer">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    isPending || !refundConfirmed || voidReason.trim().length < 3
                  }
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium cursor-pointer disabled:opacity-50">
                  {isPending ? "Voiding..." : "Confirm Void"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
