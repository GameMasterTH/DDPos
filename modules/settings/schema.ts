import { z } from "zod";

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const updateStoreSettingsSchema = z.object({
  storeName: z
    .string()
    .trim()
    .min(1, "Store name is required")
    .max(120, "Store name must be at most 120 characters"),
  branchName: z.string().trim().max(120, "Branch name must be at most 120 characters").optional(),
  address: z
    .string()
    .trim()
    .max(300, "Address must be at most 300 characters")
    .default(""),
  contact: z
    .string()
    .trim()
    .max(120, "Contact must be at most 120 characters")
    .default(""),
  receiptFooter: z
    .string()
    .trim()
    .max(300, "Receipt footer must be at most 300 characters")
    .default(""),
  timezone: z
    .string()
    .trim()
    .min(1, "Timezone is required")
    .max(64)
    .refine(isValidTimeZone, "Invalid IANA timezone identifier"),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code (e.g. THB)")
    .default("THB"),
});

export type UpdateStoreSettingsInput = z.input<
  typeof updateStoreSettingsSchema
>;
