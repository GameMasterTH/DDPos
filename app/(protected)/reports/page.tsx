import { pageStyle, titleStyle, secondaryButton } from "@/components/ui/styles";
import Link from "next/link";
import ReportsClient from "@/components/reports/ReportsClient";
import { requireRole } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import {
  getOutOfShiftRefundReport,
  getSalesReport,
} from "@/modules/reports/service";

interface ReportsPageProps {
  searchParams: Promise<{
    from?: string;
    to?: string;
  }>;
}

export default async function ReportsPage({ searchParams }: ReportsPageProps) {
  const session = await requireRole("MANAGER");
  const params = await searchParams;

  const fromDate =
    typeof params.from === "string" && params.from.trim().length > 0
      ? params.from.trim()
      : undefined;
  const toDate =
    typeof params.to === "string" && params.to.trim().length > 0
      ? params.to.trim()
      : undefined;

  let report = null;
  let outOfShiftRefunds = null;
  let errorMessage: string | null = null;

  try {
    [report, outOfShiftRefunds] = await Promise.all([
      getSalesReport(db, session.user, { fromDate, toDate }),
      getOutOfShiftRefundReport(db, session.user, { fromDate, toDate }),
    ]);
  } catch (err) {
    errorMessage =
      err instanceof Error
        ? err.message
        : "Unable to load sales report for the selected date range.";
  }

  if (!report || !outOfShiftRefunds) {
    return (
      <div className={pageStyle}>
        <div>
          <h1 className={titleStyle}>
            Sales Reports
          </h1>
          <p className="mt-1 text-sm text-muted">
            Revenue, product, category, cashier, and shift summaries
            (Asia/Bangkok)
          </p>
        </div>

        <div role="alert" className="space-y-3 rounded-2xl border border-danger/25 bg-danger-bg p-5 text-danger">
          <p className="font-semibold">Invalid report parameters</p>
          <p className="text-sm">{errorMessage}</p>
          <div>
            <Link
              href="/reports"
              className={secondaryButton}>
              Reset to Default Range
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ReportsClient key={`${report.fromDate}:${report.toDate}`} report={report} outOfShiftRefunds={outOfShiftRefunds} />
  );
}
