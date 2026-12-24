"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarRange, Download, ReceiptText, Wallet, Ban } from "lucide-react";
import { inputStyle, labelStyle, pageStyle, panelStyle, primaryButton, secondaryButton, titleStyle } from "@/components/ui/styles";
import ActivityReport from "./ActivityReport";
import ReportTable from "./ReportTable";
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
  const [pending, startTransition] = useTransition();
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
    startTransition(() => router.push(`/reports?${params.toString()}`));
  };

  const formatDateTime = (iso: string) =>
    new Date(iso).toLocaleString(DEFAULT_LOCALE, {
      timeZone: DEFAULT_TIMEZONE,
    });

  const exportUrl = `/api/reports/export?from=${encodeURIComponent(report.fromDate)}&to=${encodeURIComponent(report.toDate)}`;
  const activityExportUrl = `/api/reports/export?type=activity&from=${encodeURIComponent(report.fromDate)}&to=${encodeURIComponent(report.toDate)}`;
  const refundExportUrl = `/api/reports/export?type=out-of-shift-refunds&from=${encodeURIComponent(outOfShiftRefunds.fromDate)}&to=${encodeURIComponent(outOfShiftRefunds.toDate)}`;

  const salesColumns = ["Completed Orders", "Completed Sales", "Voided Orders", "Voided Sales"];
  const salesCells = (row: Omit<SalesReportDTO["byDay"][number], "date">) => [
    row.completedCount,
    <strong key="completed" className="font-semibold text-success">{formatThb(row.completedMinor)}</strong>,
    row.voidedCount,
    <span key="voided" className="text-danger">{formatThb(row.voidedMinor)}</span>,
  ];

  return (
    <div className={pageStyle}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className={titleStyle}>Sales Reports</h1>
        <a href={activityExportUrl} className={primaryButton}>
          <Download size={16} aria-hidden /> ส่งออกรายงานกิจกรรม CSV
        </a>
      </header>

      <form onSubmit={handleApplyRange} aria-busy={pending}
        className={panelStyle + " flex flex-wrap items-end gap-3 p-4"}>
        {[
          { label: "From", id: "report-from", value: fromDate, update: setFromDate },
          { label: "To", id: "report-to", value: toDate, update: setToDate },
        ].map(({ label, id, value, update }) => (
          <label key={id} className={labelStyle + " w-full sm:w-44"}>
            {label}
            <input id={id} type="date" value={value} aria-invalid={!!rangeError}
              aria-describedby={rangeError ? "range-error" : undefined}
              onChange={event => {
                update(event.target.value);
                setRangeError(null);
              }}
              className={inputStyle + " h-10"} />
          </label>
        ))}
        <button type="submit" disabled={pending} className={secondaryButton + " max-sm:w-full"}>
          <CalendarRange size={16} aria-hidden /> {pending ? "Loading…" : "Apply Range"}
        </button>
        {rangeError && <p id="range-error" role="alert" className="w-full text-sm text-danger">{rangeError}</p>}
      </form>
      <p className="text-sm text-muted" role="status">
        ช่วงรายงาน <strong className="text-ink">{report.fromDate} ถึง {report.toDate}</strong> · {DEFAULT_TIMEZONE}
      </p>

      <ActivityReport activity={report.activity} shifts={report.byShift} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">CSV แบบเดิมตามวันที่ขายและสถานะบิลปัจจุบัน</p>
        <a href={exportUrl} className={secondaryButton}><Download size={16} aria-hidden /> Export CSV</a>
      </div>
      <details className={panelStyle + " min-w-0 p-4"}>
        <summary className="cursor-pointer font-bold">รายละเอียดตามวันที่ขายเดิมและสถานะบิลปัจจุบัน</summary>
        <p className="my-3 text-sm text-muted">
          ตารางในส่วนนี้จัดบิลตามวันที่ขายเดิม แม้จะคืนเงินคนละวัน ใช้รายงานกิจกรรมด้านบนเพื่อตรวจยอดตามวันที่คืนเงิน
        </p>
        <div className="grid min-w-0 gap-4">
      <div className="grid gap-3 [overflow-wrap:anywhere] sm:grid-cols-3">
        <div className={panelStyle + " p-4"}>
          <ReceiptText className="float-right text-primary" size={19} aria-hidden />
          <p className="text-sm font-medium text-muted">Gross Sales</p>
          <p className="mt-2 text-xl font-bold tabular-nums xl:text-2xl text-ink">
            {formatThb(report.summary.grossSalesMinor)}
          </p>
          <p className="mt-1 text-xs text-muted">
            All recorded sales before voids
          </p>
        </div>

        <div className="rounded-2xl bg-primary p-4 text-white shadow-sm">
          <Wallet className="float-right" size={19} aria-hidden />
          <p className="text-sm font-medium text-white/90">
            Net / Completed Sales
          </p>
          <p className="mt-2 text-xl font-bold tabular-nums xl:text-2xl text-white">
            {formatThb(report.summary.netSalesMinor)}
          </p>
          <p className="mt-1 text-xs text-white/90">
            {report.summary.completedCount} completed{" "}
            {report.summary.completedCount === 1 ? "order" : "orders"} (
            {formatThb(report.summary.completedSalesMinor)})
          </p>
          {report.summary.completedDiscountMinor > 0 && (
            <p className="mt-1 text-xs text-white/90">
              Gross: {formatThb(report.summary.completedGrossMinor)} · Discount:
              -{formatThb(report.summary.completedDiscountMinor)}
            </p>
          )}
        </div>

        <div className={panelStyle + " p-4"}>
          <Ban className="float-right text-danger" size={19} aria-hidden />
          <p className="text-sm font-medium text-muted">Voided Sales</p>
          <p className="mt-2 text-xl font-bold tabular-nums xl:text-2xl text-danger">
            {formatThb(report.summary.voidedSalesMinor)}
          </p>
          <p className="mt-1 text-xs text-muted">
            {report.summary.voidedCount} voided{" "}
            {report.summary.voidedCount === 1 ? "order" : "orders"}
          </p>
        </div>
      </div>

      <ReportTable title="Daily Breakdown" columns={["Date", ...salesColumns]} numeric={4}
        empty="No daily sales data found for this date range."
        rows={report.byDay.map(row => ({ key: row.date, cells: [row.date, ...salesCells(row)] }))} />

      <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
        <ReportTable title="Top Products" columns={["SKU", "Product", "Qty Sold", "Revenue"]} numeric={2}
          empty="No product sales found for this date range."
          rows={report.byProduct.map(row => ({
            key: row.productId, cells: [row.sku, row.name, row.qtySold, formatThb(row.revenueMinor)],
          }))} />
        <ReportTable title="By Category" columns={["Category", "Qty Sold", "Revenue"]} numeric={2}
          empty="No category sales found for this date range."
          rows={report.byCategory.map(row => ({
            key: row.category, cells: [row.category, row.qtySold, formatThb(row.revenueMinor)],
          }))} />
      </div>

      <ReportTable title="By Cashier" columns={["Cashier", ...salesColumns]} numeric={4}
        empty="No cashier sales found for this date range."
        rows={report.byCashier.map(row => ({ key: row.cashierId, cells: [row.cashierName, ...salesCells(row)] }))} />

      <ReportTable title="By Shift" columns={["Cashier", "Status", "Opened At", ...salesColumns]} numeric={4}
        empty="No shift sales found for this date range."
        rows={report.byShift.map(row => ({
          key: row.shiftId,
          cells: [row.cashierName, <span key="status" className="rounded-full bg-surface-warm px-2 py-1 text-xs text-primary">
            {row.status}
          </span>, formatDateTime(row.openedAt), ...salesCells(row)],
        }))} />

        </div>
      </details>

      <ReportTable title="Out-of-Shift Refund Reconciliation (Refund Date)"
        columns={["Invoice", "Refunded At", "Sold At", "Manager", "Channel", "Reason", "Amount"]} numeric={1}
        empty="No out-of-shift refunds recorded for this refund date range."
        rows={outOfShiftRefunds.items.map(item => ({
          key: item.saleId,
          cells: [
            item.invoiceNo, formatDateTime(item.refundedAt), formatDateTime(item.soldAt), item.actorUsername,
            <span key="channel" className="text-warning">
              {item.channel === "OUT_OF_SHIFT_MANAGER" ? "Manager Reserve" : "Legacy / Unknown"}
            </span>,
            item.reason || "—", <strong key="amount" className="text-danger">{formatThb(item.amountMinor)}</strong>,
          ],
        }))}>
        <div className="flex flex-wrap items-center justify-between gap-3 bg-warning-bg px-5 py-3">
          <div className="min-w-48 flex-1">
            <p className="text-xs text-muted mt-0.5">
              Manager cash reserve refunds executed without an open shift ·
              grouped by refund date ({outOfShiftRefunds.timezone}).
            </p>
          </div>
          <a
            href={refundExportUrl}
            className={secondaryButton}>
            <Download size={14} />
            <span>Export Refunds CSV</span>
          </a>
        </div>

        <div className="grid grid-cols-1 gap-4 px-5 py-4 sm:grid-cols-3 border-b border-border-warm tabular-nums [overflow-wrap:anywhere]">
          <div>
            <p className="text-xs font-medium text-muted">
              Total Out-of-Shift Refunds
            </p>
            <p className="mt-1 text-xl font-bold text-ink">
              {formatThb(outOfShiftRefunds.summary.totalRefundMinor)}
            </p>
            <p className="text-xs text-muted">
              {outOfShiftRefunds.summary.count}{" "}
              {outOfShiftRefunds.summary.count === 1 ? "refund" : "refunds"}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-muted">
              Manager Cash Reserve
            </p>
            <p className="mt-1 text-xl font-bold text-warning">
              {formatThb(outOfShiftRefunds.summary.managerReserveMinor)}
            </p>
            <p className="text-xs text-muted">
              {outOfShiftRefunds.summary.managerReserveCount} attributed
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-muted">
              Legacy / Unknown Source
            </p>
            <p className="mt-1 text-xl font-bold text-muted">
              {formatThb(outOfShiftRefunds.summary.legacyUnknownMinor)}
            </p>
            <p className="text-xs text-muted">
              {outOfShiftRefunds.summary.legacyUnknownCount} unattributed
            </p>
          </div>
        </div>

      </ReportTable>

      <p className="text-xs text-muted">
        All dates and timestamps are reported in {DEFAULT_TIMEZONE} timezone.
        Report schema version: {report.schemaVersion}.
      </p>
    </div>
  );
}
