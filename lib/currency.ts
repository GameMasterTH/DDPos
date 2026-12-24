/**
 * Integer minor-unit (THB satang = baht * 100) helpers.
 * Avoids floating-point arithmetic for all monetary calculations.
 */

export const DEFAULT_CURRENCY = "THB";
export const DEFAULT_LOCALE = "th-TH";
export const DEFAULT_TIMEZONE = "Asia/Bangkok";
export const MAX_SAFE_MINOR_INT32 = 2_000_000_000; // Fits PostgreSQL INT4 safely

const thbFormatter = new Intl.NumberFormat(DEFAULT_LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatThb(minorUnits: number): string {
  if (!Number.isInteger(minorUnits)) {
    throw new Error("Monetary amount must be an integer in minor units (satang).");
  }
  const negative = minorUnits < 0;
  const abs = Math.abs(minorUnits);
  const baht = Math.floor(abs / 100);
  const satang = abs % 100;
  const formatted = thbFormatter.format(baht + satang / 100);
  return `${negative ? "-" : ""}฿${formatted}`;
}

export function minorToBahtInput(minorUnits: number): string {
  const baht = Math.floor(minorUnits / 100);
  const satang = Math.abs(minorUnits % 100);
  return `${baht}.${String(satang).padStart(2, "0")}`;
}

/**
 * Parses a decimal baht string (e.g. "165", "165.5", "165.50") into integer satang
 * using exact string splitting (never float multiplication).
 */
export function parseBahtToMinor(input: string, maxMinor = MAX_SAFE_MINOR_INT32): number | null {
  const trimmed = input.trim().replaceAll(",", "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) {
    return null;
  }

  const [bahtPart, satangPart = ""] = trimmed.split(".");
  const baht = Number.parseInt(bahtPart, 10);
  const satang = Number.parseInt(satangPart.padEnd(2, "0"), 10);

  if (!Number.isSafeInteger(baht) || !Number.isSafeInteger(satang)) {
    return null;
  }

  const totalMinor = baht * 100 + satang;
  if (!Number.isSafeInteger(totalMinor) || totalMinor > maxMinor) {
    return null;
  }

  return totalMinor;
}
