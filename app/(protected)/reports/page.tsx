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
      <div className="p-4 sm:p-6 lg:p-8">
        <div className="mb-6">
          <h1 className="text-3xl font-bold text-[#30241F] sm:text-4xl">
            Sales Reports
          </h1>
          <p className="mt-2 text-[#71665F]">
            Revenue, product, category, cashier, and shift summaries
            (Asia/Bangkok)
          </p>
        </div>

        <div className="space-y-3 rounded-[16px] border border-[#A32F35]/25 bg-[#FBE8E8] p-6 text-[#A32F35]">
          <p className="font-semibold">Invalid report parameters</p>
          <p className="text-sm">{errorMessage}</p>
          <div>
            <Link
              href="/reports"
              className="inline-block rounded-[10px] bg-[#A32F35] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#87252A]">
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
