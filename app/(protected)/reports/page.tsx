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
      <div className="p-8">
        <div className="mb-8">
          <h1 className="text-5xl font-bold">Sales Reports</h1>
          <p className="text-gray-500 mt-2">
            Revenue, product, category, cashier, and shift summaries
            (Asia/Bangkok)
          </p>
        </div>

        <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-red-800 space-y-3">
          <p className="font-semibold">Invalid report parameters</p>
          <p className="text-sm">{errorMessage}</p>
          <div>
            <Link
              href="/reports"
              className="inline-block rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 transition">
              Reset to Default Range
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ReportsClient report={report} outOfShiftRefunds={outOfShiftRefunds} />
  );
}
