"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, ReceiptText, Search, SlidersHorizontal } from "lucide-react";
import ReceiptModal from "@/components/pos/ReceiptModal";
import Dialog from "@/components/ui/Dialog";
import {
  dangerButton, inputStyle, labelStyle, pageStyle, panelStyle, primaryButton,
  rowAction, secondaryButton, titleStyle,
} from "@/components/ui/styles";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb, parseBahtToMinor } from "@/lib/currency";
import {
  getSaleReceiptAction,
  getVoidReturnValueRequirementsAction,
  voidSaleAction,
} from "@/modules/sales/actions";
import type { SaleListResult, SaleSummaryDTO, VoidReturnValueRequirement } from "@/modules/sales/queries";
import type { ReceiptDTO } from "@/modules/sales/service";

const columns = [
  { label: "Invoice", align: "" },
  { label: "Date (Bangkok)", align: "" },
  { label: "Cashier", align: "" },
  { label: "Items", align: "xl:text-right" },
  { label: "Total (THB)", align: "xl:text-right" },
  { label: "Status", align: "" },
  { label: "Actions", align: "xl:text-right" },
];

const mobileLabel = "mb-0.5 block text-xs font-medium text-muted xl:hidden";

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

  const [loadingReceiptId, setLoadingReceiptId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptDTO | null>(null);
  const [voidTarget, setVoidTarget] = useState<SaleSummaryDTO | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [refundConfirmed, setRefundConfirmed] = useState(false);
  const [fullReturnConfirmed, setFullReturnConfirmed] = useState(false);
  const [returnRequirements, setReturnRequirements] = useState<VoidReturnValueRequirement[] | null>(null);
  const returnPreviewRequest = useRef<symbol | null>(null);

  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
    saleId?: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();
  const [isFiltering, startFilterTransition] = useTransition();

  const dismissVoid = () => {
    returnPreviewRequest.current = null;
    setVoidTarget(null);
    setFeedback(null);
  };

  const navigateWithFilters = (nextPage: number) => {
    const params = new URLSearchParams();
    if (invoice.trim()) params.set("invoice", invoice.trim());
    if (status !== "all") params.set("status", status);
    if (fromDate) params.set("from", fromDate);
    if (toDate) params.set("to", toDate);
    if (nextPage > 1) params.set("page", String(nextPage));
    const qs = params.toString();
    startFilterTransition(() => {
      router.push(qs ? `/transactions?${qs}` : "/transactions");
    });
  };

  const handleOpenReceipt = (saleId: string) => {
    setFeedback(null);
    setLoadingReceiptId(saleId);
    startTransition(async () => {
      try {
        const res = await getSaleReceiptAction(saleId);
        if (!res.ok) {
          setFeedback({ type: "error", text: res.message, saleId });
          return;
        }
        setReceipt(res.data);
      } catch {
        setFeedback({ type: "error", text: "Could not load this receipt. Please try again.", saleId });
      } finally {
        setLoadingReceiptId(null);
      }
    });
  };

  const handleOpenVoid = async (sale: SaleSummaryDTO) => {
    const request = Symbol();
    returnPreviewRequest.current = request;
    setFeedback(null);
    setVoidTarget(sale);
    setFullReturnConfirmed(false);
    setVoidReason("");
    setRefundConfirmed(false);
    setReturnRequirements(null);
    try {
      const result = await getVoidReturnValueRequirementsAction(sale.id);
      if (returnPreviewRequest.current !== request) return;
      if (result.ok) setReturnRequirements(result.data);
      else setFeedback({ type: "error", text: result.message });
    } catch {
      if (returnPreviewRequest.current === request) {
        setFeedback({ type: "error", text: "Could not check return costs. Close this dialog and try again." });
      }
    }
  };

  const handleConfirmVoid = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!voidTarget || !returnRequirements) return;
    setFeedback(null);
    const form = new FormData(e.currentTarget);
    const returnValues: { productId: string; valueMinor: number }[] = [];
    for (const { productId } of returnRequirements) {
      const valueMinor = parseBahtToMinor(String(form.get(`return-value-${productId}`) ?? ""));
      if (valueMinor === null) {
        setFeedback({ type: "error", text: "Enter a valid total return cost in baht for each listed SKU." });
        return;
      }
      returnValues.push({ productId, valueMinor });
    }

    startTransition(async () => {
      try {
        const res = await voidSaleAction({
          saleId: voidTarget.id,
          reason: voidReason,
          refundConfirmed,
          fullReturnConfirmed,
          returnValues,
        });

        if (!res.ok) {
          setFeedback({ type: "error", text: res.message });
          // Inventory can change between opening the dialog and submitting it.
          if (res.code === "VALIDATION_ERROR") {
            const updated = await getVoidReturnValueRequirementsAction(voidTarget.id);
            if (updated.ok) setReturnRequirements(updated.data);
          }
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
      } catch {
        setFeedback({
          type: "error",
          text: "Could not confirm the void. Review the transaction status before retrying.",
        });
      }
    });
  };

  const formatDateTime = (iso: string) =>
    new Date(iso).toLocaleString(DEFAULT_LOCALE, {
      timeZone: DEFAULT_TIMEZONE,
    });

  const filtered = Boolean(initialInvoice || initialStatus !== "all" || initialFromDate || initialToDate);
  const FeedbackIcon = feedback?.type === "success" ? CircleCheck : CircleAlert;

  return (
    <div className={pageStyle}>
      <header>
        <h1 className={titleStyle}>Transactions</h1>
        <p className="mt-1 text-sm text-muted">
          {isScopedToOwnSales
            ? "Your sales history and receipt reprints"
            : "Store sales history, receipt reprints, and audited voids"}{" "}
          <span className="whitespace-nowrap">· {DEFAULT_TIMEZONE}</span>
        </p>
      </header>

      {feedback && !feedback.saleId && !voidTarget && (
        <div
          role={feedback.type === "success" ? "status" : "alert"}
          className={`flex items-start gap-2.5 rounded-xl px-4 py-3 text-sm ${
            feedback.type === "success" ? "bg-success-bg text-success" : "bg-danger-bg text-danger"
          }`}>
          <FeedbackIcon size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
          <p>{feedback.text}</p>
        </div>
      )}

      <section aria-label="Sales summary" className="grid gap-3 sm:grid-cols-2">
        <article className={`${panelStyle} flex items-start gap-3.5 p-4 sm:p-5`}>
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-success-bg text-success">
            <ReceiptText size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold">Completed sales</h2>
            <p className="mt-0.5 text-xs text-muted">Filtered range</p>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="wrap-anywhere text-2xl font-bold tracking-tight tabular-nums">
                {formatThb(initialData.summary.completedTotalMinor)}
              </p>
              <p className="text-sm text-muted tabular-nums">{initialData.summary.completedCount} orders</p>
            </div>
          </div>
        </article>
        <article className={`${panelStyle} flex items-start gap-3.5 p-4 sm:p-5`}>
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-danger-bg text-danger">
            <Ban size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold">Voided sales</h2>
            <p className="mt-0.5 text-xs text-muted">Excluded from net revenue</p>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="wrap-anywhere text-2xl font-bold tracking-tight text-danger tabular-nums">
                {formatThb(initialData.summary.voidedTotalMinor)}
              </p>
              <p className="text-sm text-muted tabular-nums">{initialData.summary.voidedCount} voided</p>
            </div>
          </div>
        </article>
      </section>

      <section aria-labelledby="transaction-history-title" className={`${panelStyle} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 sm:px-5">
          <h2 id="transaction-history-title" className="text-base font-semibold">Sales history</h2>
          <p aria-live="polite" className="text-xs text-muted tabular-nums">
            {isFiltering ? "Updating transactions…" : `${initialData.totalCount} records`}
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            navigateWithFilters(1);
          }}
          className="grid grid-cols-2 items-end gap-3 border-b border-border-warm px-4 py-4 sm:px-5 xl:grid-cols-[minmax(10rem,1.5fr)_repeat(3,minmax(8rem,1fr))_auto]">
          <label className={`${labelStyle} col-span-2 xl:col-span-1`}>
            Invoice
            <span className="relative block">
              <Search size={16} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
              <input
                type="search"
                placeholder="Search invoice..."
                value={invoice}
                onChange={(e) => setInvoice(e.target.value)}
                className={`${inputStyle} min-h-11 pl-9`}
              />
            </span>
          </label>
          <label className={`${labelStyle} col-span-2 xl:col-span-1`}>
            Status
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as "all" | "COMPLETED" | "VOIDED")}
              className={`${inputStyle} min-h-11`}>
              <option value="all">All Status</option>
              <option value="COMPLETED">Completed</option>
              <option value="VOIDED">Voided</option>
            </select>
          </label>
          <label className={labelStyle}>
            From date
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className={`${inputStyle} min-h-11`}
            />
          </label>
          <label className={labelStyle}>
            To date
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className={`${inputStyle} min-h-11`}
            />
          </label>
          <button
            type="submit"
            disabled={isPending || isFiltering}
            className={`${primaryButton} col-span-2 min-h-11 xl:col-span-1`}>
            <SlidersHorizontal size={16} aria-hidden="true" />
            Apply Filters
          </button>
        </form>

        {initialData.items.length > 0 ? (
          <div
            role="region"
            aria-labelledby="transaction-history-title"
            aria-busy={isFiltering}
            tabIndex={0}
            className="scrollbar-subtle focus-visible:-outline-offset-2 xl:overflow-x-auto">
            <table role="table" className="w-full border-collapse text-left text-sm max-xl:block xl:min-w-[850px]">
              <thead role="rowgroup" className="max-xl:sr-only">
                <tr role="row">
                  {columns.map(({ label, align }) => (
                    <th
                      key={label}
                      scope="col"
                      role="columnheader"
                      className={`border-b border-border-warm bg-canvas px-4 py-3 text-xs font-semibold whitespace-nowrap text-muted ${align}`}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup" className="max-xl:block">
                {initialData.items.map((sale) => (
                  <tr
                    key={sale.id}
                    role="row"
                    className="border-b border-border-warm/70 last:border-b-0 max-xl:grid max-xl:grid-cols-2 max-xl:gap-3 max-xl:p-4 xl:hover:bg-canvas/65 xl:[&>td]:px-4 xl:[&>td]:py-3 xl:[&>td]:align-top">
                    <td role="cell" className="min-w-0 wrap-anywhere max-xl:col-span-2">
                      <span aria-hidden="true" className={mobileLabel}>Invoice</span>
                      <span className="font-mono text-xs font-semibold">{sale.invoiceNo}</span>
                    </td>
                    <td role="cell" className="min-w-0 text-muted max-xl:col-span-2 xl:whitespace-nowrap">
                      <span aria-hidden="true" className={mobileLabel}>Date (Bangkok)</span>
                      {formatDateTime(sale.createdAt)}
                    </td>
                    <td role="cell" className="min-w-0 wrap-anywhere">
                      <span aria-hidden="true" className={mobileLabel}>Cashier</span>
                      {sale.cashierName}
                    </td>
                    <td role="cell" className="tabular-nums xl:text-right">
                      <span aria-hidden="true" className={mobileLabel}>Items</span>
                      {sale.itemCount}
                    </td>
                    <td role="cell" className="min-w-0 font-semibold tabular-nums max-xl:wrap-anywhere xl:text-right xl:whitespace-nowrap">
                      <span aria-hidden="true" className={mobileLabel}>Total (THB)</span>
                      {formatThb(sale.totalMinor)}
                    </td>
                    <td role="cell" className="min-w-0 wrap-anywhere">
                      <span aria-hidden="true" className={mobileLabel}>Status</span>
                      <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
                        sale.status === "COMPLETED" ? "bg-success-bg text-success" : "bg-danger-bg text-danger"
                      }`}>
                        {sale.status}
                      </span>
                      {sale.status === "VOIDED" && (
                        <div className="mt-1 space-y-0.5 text-xs text-muted xl:min-w-32">
                          <p>Reason: {sale.voidReason}</p>
                          {sale.refundConfirmedAt && (
                            <p>Cash refund recorded by {sale.voidedByUsername ?? "manager"}</p>
                          )}
                        </div>
                      )}
                    </td>
                    <td role="cell" className="max-xl:col-span-2 max-xl:border-t max-xl:border-border-warm/70 max-xl:pt-3">
                      <div className="flex flex-wrap gap-2 xl:justify-end">
                        <button
                          type="button"
                          disabled={isPending || isFiltering}
                          onClick={() => handleOpenReceipt(sale.id)}
                          className={`${rowAction} whitespace-nowrap text-primary hover:bg-canvas`}>
                          <ReceiptText size={15} aria-hidden="true" />
                          {loadingReceiptId === sale.id ? "Loading receipt…" : "Receipt / Reprint"}
                        </button>
                        {canVoid && sale.status === "COMPLETED" && (
                          <button
                            type="button"
                            disabled={isPending || isFiltering}
                            onClick={() => handleOpenVoid(sale)}
                            className={`${rowAction} text-danger hover:bg-danger-bg`}>
                            Void
                          </button>
                        )}
                      </div>
                      {feedback?.saleId === sale.id && (
                        <p role="alert" className="mt-2 rounded-lg bg-danger-bg px-3 py-2 text-xs text-danger">
                          {feedback.text}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex min-h-48 flex-col items-center justify-center gap-2 px-5 py-10 text-center">
            <div className="mb-1 grid size-11 place-items-center rounded-full bg-canvas text-muted">
              {filtered ? <Search size={20} aria-hidden="true" /> : <ReceiptText size={20} aria-hidden="true" />}
            </div>
            <p role="status" className="text-sm font-semibold">
              {filtered ? "No transactions match your filters." : "No transactions recorded yet."}
            </p>
          </div>
        )}

        {initialData.totalPages > 1 && (
          <nav
            aria-label="Transaction pages"
            className="flex flex-wrap items-center justify-between gap-3 border-t border-border-warm bg-canvas/60 px-4 py-3 sm:px-5">
            <p className="text-xs text-muted tabular-nums">
              Page {initialData.page} of {initialData.totalPages}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isPending || isFiltering || initialData.page <= 1}
                onClick={() => navigateWithFilters(initialData.page - 1)}
                className={secondaryButton}>
                <ChevronLeft size={16} aria-hidden="true" />
                Previous
              </button>
              <button
                type="button"
                disabled={isPending || isFiltering || initialData.page >= initialData.totalPages}
                onClick={() => navigateWithFilters(initialData.page + 1)}
                className={secondaryButton}>
                Next
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          </nav>
        )}
      </section>

      {receipt && (
        <ReceiptModal receipt={receipt} isReprint onClose={() => setReceipt(null)} />
      )}

      {voidTarget && (
        <Dialog
          title="Void Sale"
          onClose={dismissVoid}
          busy={isPending}
          footer={
            <>
              <button type="button" onClick={dismissVoid} disabled={isPending} className={secondaryButton}>
                Cancel
              </button>
              <button
                type="submit"
                form="void-sale-form"
                disabled={isPending || !returnRequirements || !refundConfirmed || (!!voidTarget.orderNo && !fullReturnConfirmed) || voidReason.trim().length < 3}
                className={dangerButton}>
                {isPending ? "Voiding..." : "Confirm Void"}
              </button>
            </>
          }>
          <form id="void-sale-form" onSubmit={handleConfirmVoid} className="space-y-4">
            <div className="rounded-xl bg-danger-bg px-4 py-3 text-sm text-danger">
              <p>
                Invoice <strong className="font-mono wrap-anywhere">{voidTarget.invoiceNo}</strong>{" "}
                <strong className="tabular-nums">({formatThb(voidTarget.totalMinor)})</strong>
              </p>
              <p className="mt-1">Voiding reverses stock once and records an audit entry. This action cannot be undone.</p>
            </div>
            <label className={labelStyle}>
              Void Reason (required)
              <textarea
                required
                data-initial-focus
                minLength={3}
                rows={3}
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                disabled={isPending}
                placeholder="e.g. Customer returned order before pickup"
                className={inputStyle}
              />
            </label>
            {returnRequirements === null && !feedback && <p role="status">Checking return costs…</p>}
            {Boolean(returnRequirements?.length) && (
              <fieldset disabled={isPending} className="space-y-3 rounded-xl border border-border-warm px-3 pb-3">
                <legend className="px-1 text-sm font-semibold">Return cost for out-of-stock SKUs</legend>
                <p className="text-sm text-muted">
                  These items have no original sale cost or stock to value the return. Enter the verified total cost
                  in baht for the full quantity shown per SKU.
                </p>
                {returnRequirements?.map(({ productId, sku, name, quantity }) => (
                  <label key={productId} className={labelStyle}>
                    {name} ({sku}) · {quantity} returned · Total cost (THB)
                    <input
                      className={inputStyle}
                      name={`return-value-${productId}`}
                      required
                      inputMode="decimal"
                      pattern="[0-9]+([.][0-9]{1,2})?"
                      maxLength={11}
                    />
                  </label>
                ))}
              </fieldset>
            )}
            {voidTarget.orderNo && <label className="flex gap-3 p-3 text-sm">
              <input type="checkbox" required checked={fullReturnConfirmed} disabled={isPending}
                onChange={e => setFullReturnConfirmed(e.target.checked)} />
              ออร์เดอร์ {voidTarget.orderNo} รับสินค้าคืนครบทุกชิ้นและขายต่อได้
            </label>}
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border-warm bg-canvas/65 p-3 text-sm text-ink">
              <input
                type="checkbox"
                checked={refundConfirmed}
                onChange={(e) => setRefundConfirmed(e.target.checked)}
                disabled={isPending}
                className="mt-0.5 size-4 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed"
              />
              <span>
                I confirm that the cash refund of{" "}
                <strong>{formatThb(voidTarget.totalMinor)}</strong> has been
                handed back to the customer. No automatic electronic refund is performed.
              </span>
            </label>
            {feedback?.type === "error" && (
              <p role="alert" className="rounded-xl bg-danger-bg px-4 py-3 text-sm text-danger">
                {feedback.text}
              </p>
            )}
          </form>
        </Dialog>
      )}
    </div>
  );
}
