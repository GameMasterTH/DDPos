import { NextResponse } from "next/server";
import { db } from "@/lib/server/db";
import { logEvent } from "@/lib/server/logger";

export const dynamic = "force-dynamic";

export async function GET() {
  const timestamp = new Date().toISOString();

  try {
    await db.$queryRaw`SELECT 1`;
    return NextResponse.json(
      {
        status: "ok",
        database: "ok",
        timestamp,
      },
      { status: 200 },
    );
  } catch {
    logEvent("error", "healthcheck_db_failed");
    return NextResponse.json(
      {
        status: "degraded",
        database: "error",
        timestamp,
      },
      { status: 503 },
    );
  }
}
