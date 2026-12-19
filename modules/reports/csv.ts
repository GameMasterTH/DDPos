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
