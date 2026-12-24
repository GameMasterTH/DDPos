import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import {
  exportActivityCsv,
  exportOutOfShiftRefundCsv,
  exportSalesCsv,
} from "@/modules/reports/service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 },
    );
  }

  const fromDate = request.nextUrl.searchParams.get("from") ?? undefined;
  const toDate = request.nextUrl.searchParams.get("to") ?? undefined;
  const exportType = request.nextUrl.searchParams.get("type");

  try {
    const result =
      exportType === "activity"
        ? await exportActivityCsv(db, session.user, { fromDate, toDate })
        : exportType === "out-of-shift-refunds"
        ? await exportOutOfShiftRefundCsv(db, session.user, {
            fromDate,
            toDate,
          })
        : await exportSalesCsv(db, session.user, {
            fromDate,
            toDate,
          });

    return new NextResponse(result.csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof AppError) {
      const status =
        err.code === "UNAUTHENTICATED"
          ? 401
          : err.code === "FORBIDDEN"
            ? 403
            : err.code === "VALIDATION_ERROR"
              ? 400
              : 500;
      return NextResponse.json(
        { error: err.message },
        { status },
      );
    }

    return NextResponse.json(
      { error: "Unable to export sales report." },
      { status: 500 },
    );
  }
}
