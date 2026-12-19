import { z } from "zod";
import { getBangkokDateString } from "@/lib/time";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_PATTERN.test(dateStr)) {
    return false;
  }
  const [year, month, day] = dateStr.split("-").map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

function toBangkokMidnightMs(dateStr: string): number {
  return Date.parse(`${dateStr}T00:00:00.000+07:00`);
}

function shiftBangkokDate(dateStr: string, deltaDays: number): string {
  const shifted = new Date(toBangkokMidnightMs(dateStr) + deltaDays * MS_PER_DAY);
  return getBangkokDateString(shifted);
}

const optionalDateSchema = z
  .string()
  .trim()
  .refine(
    (val) => val === "" || isValidCalendarDate(val),
    "Date must be a valid YYYY-MM-DD calendar date",
  )
  .optional()
  .transform((val) => (val && val.length > 0 ? val : undefined));

export const salesReportQuerySchema = z
  .object({
    fromDate: optionalDateSchema,
    toDate: optionalDateSchema,
    limit: z.coerce
      .number()
      .int("Limit must be a whole number")
      .min(1, "Limit must be at least 1")
      .max(100, "Limit must be at most 100")
      .default(50),
  })
  .transform((raw) => {
    const today = getBangkokDateString();
    const toDate = raw.toDate ?? today;
    const fromDate = raw.fromDate ?? shiftBangkokDate(toDate, -6);
    return {
      fromDate,
      toDate,
      limit: raw.limit,
    };
  })
  .refine((val) => val.fromDate <= val.toDate, {
    message: "fromDate must be on or before toDate",
    path: ["fromDate"],
  })
  .refine(
    (val) => {
      const spanDays =
        Math.round(
          (toBangkokMidnightMs(val.toDate) - toBangkokMidnightMs(val.fromDate)) /
            MS_PER_DAY,
        ) + 1;
      return spanDays <= 366;
    },
    {
      message: "Date range cannot exceed 366 days",
      path: ["toDate"],
    },
  );

export type SalesReportQueryInput = z.input<typeof salesReportQuerySchema>;
