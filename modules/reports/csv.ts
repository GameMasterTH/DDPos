import { AppError } from "@/lib/server/errors";
import type { Activity } from "./activity";

export const CSV_SCHEMA_VERSION = "1.0";

export interface SalesCsvRow {
  schemaVersion: string;
  invoiceNo: string;
  createdAtBangkok: string;
  status: string;
  cashierName: string;
  shiftId: string | null;
  paymentMethod: string | null;
  totalBaht: string;
  voidReason: string | null;
}

const CSV_HEADER =
  "schemaVersion,invoiceNo,createdAtBangkok,status,cashierName,shiftId,paymentMethod,totalBaht,voidReason";

const FORMULA_LEADING_CHARS = new Set(["=", "+", "-", "@", "\t", "\r"]);
const FORMULA_TRIMMED_CHARS = new Set(["=", "+", "-", "@"]);

export function sanitizeCsvCell(
  value: string | number | null | undefined,
): string {
  if (value === null || value === undefined) {
    return "";
  }

  let str = String(value);

  if (str.length > 0) {
    const firstChar = str[0];
    const trimmedFirstChar = str.trimStart()[0];
    if (
      FORMULA_LEADING_CHARS.has(firstChar) ||
      (trimmedFirstChar !== undefined && FORMULA_TRIMMED_CHARS.has(trimmedFirstChar))
    ) {
      str = `'${str}`;
    }
  }

  if (
    str.includes('"') ||
    str.includes(",") ||
    str.includes("\n") ||
    str.includes("\r")
  ) {
    return `"${str.replaceAll('"', '""')}"`;
  }

  return str;
}

export function buildSalesCsv(rows: SalesCsvRow[]): string {
  const lines: string[] = [CSV_HEADER];

  for (const row of rows) {
    const cells = [
      row.schemaVersion,
      row.invoiceNo,
      row.createdAtBangkok,
      row.status,
      row.cashierName,
      row.shiftId,
      row.paymentMethod,
      row.totalBaht,
      row.voidReason,
    ];
    lines.push(cells.map(sanitizeCsvCell).join(","));
  }

  return `\uFEFF${lines.join("\r\n")}`;
}

export interface OutOfShiftRefundCsvRow {
  schemaVersion: string;
  invoiceNo: string;
  refundedAtBangkok: string;
  soldAtBangkok: string;
  soldInShiftId: string | null;
  actorUsername: string;
  channel: "OUT_OF_SHIFT_MANAGER" | "LEGACY_UNKNOWN";
  amountBaht: string;
  reason: string | null;
}

const REFUND_CSV_HEADER =
  "schemaVersion,invoiceNo,refundedAtBangkok,soldAtBangkok,soldInShiftId,actorUsername,channel,amountBaht,reason";

export function buildOutOfShiftRefundCsv(
  rows: OutOfShiftRefundCsvRow[],
): string {
  const lines: string[] = [REFUND_CSV_HEADER];

  for (const row of rows) {
    const cells = [
      row.schemaVersion,
      row.invoiceNo,
      row.refundedAtBangkok,
      row.soldAtBangkok,
      row.soldInShiftId,
      row.actorUsername,
      row.channel,
      row.amountBaht,
      row.reason,
    ];
    lines.push(cells.map(sanitizeCsvCell).join(","));
  }

  return `\uFEFF${lines.join("\r\n")}`;
}

export function buildActivityCsv(data: Activity, from: string, to: string, maxRows: number) {
  const rows: (string | number | null)[][] = [];
  const add = (section: string, key: string, metrics: Record<string, string | number | null>) => {
    for (const [measure, value] of Object.entries(metrics)) {
      if (rows.length === maxRows) {
        throw new AppError("VALIDATION_ERROR", `Activity export exceeds the ${maxRows}-row limit.`);
      }
      rows.push([from, to, section, key, measure, value]);
    }
  };
  add("activity", "Bangkok", { soldMinor: data.soldMinor, refundMinor: data.refundMinor, netMinor: data.netMinor });
  add("cost", "sale_and_refund_lines", data.cost);
  for (const { date, ...values } of data.byDay) add("day", date, values);
  for (const { shiftId, ...values } of data.drawers) add("cash", shiftId ?? "OUTSIDE_SHIFT", values);
  add("demand", "pickup_date", { pending: data.demand.pending, unallocated: data.demand.unallocated, allocated: data.demand.allocated, ready: data.demand.ready });
  add("production", "created", { plannedUnits: data.demand.plannedUnits });
  const { producedUnits, wasteUnits, lossMinor } = data.demand;
  add("production", "completed", { producedUnits, wasteUnits, lossMinor });
  for (const { sku, name, ...values } of data.stock) add("stock_now", sku, { name, ...values });
  const lines = ["fromBangkok,toBangkok,section,key,measure,value", ...rows.map(row =>
    row.map((cell, i) => i === 5 && row[4] !== "name" && row[4] !== "cashierName" && /^-\d+(\.\d+)?$/.test(String(cell))
      ? String(cell) : sanitizeCsvCell(cell)).join(","))];
  return { csv: "\uFEFF" + lines.join("\r\n"), rowCount: rows.length };
}
