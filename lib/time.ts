import { DEFAULT_TIMEZONE } from "./currency";

/**
 * Returns the YYYY-MM-DD calendar date in Asia/Bangkok timezone.
 */
export function getBangkokDateString(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: DEFAULT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Converts a YYYY-MM-DD date in Asia/Bangkok (UTC+07:00, no DST) into [startUtc, endUtcExclusive).
 */
export function getBangkokDayRange(dateStr?: string): {
  dateStr: string;
  startUtc: Date;
  endUtcExclusive: Date;
} {
  const resolved =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
      ? dateStr
      : getBangkokDateString();

  const startUtc = new Date(`${resolved}T00:00:00.000+07:00`);
  const endUtcExclusive = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000);

  return { dateStr: resolved, startUtc, endUtcExclusive };
}
