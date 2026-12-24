import { z } from "zod";

export const adjustStockSchema = z.object({
  valueMinor: z.number().int().nonnegative().optional(),
  productId: z.string().trim().min(1, "Product ID is required"),
  delta: z
    .number()
    .int("Adjustment quantity must be a whole number")
    .refine((val) => val !== 0, "Adjustment quantity cannot be zero")
    .refine(
      (val) => Math.abs(val) <= 1_000_000,
      "Adjustment quantity exceeds supported limit",
    ),
  reason: z
    .string()
    .trim()
    .min(2, "Reason is required (min 2 characters)")
    .max(200, "Reason must be at most 200 characters"),
});

export const listMovementsSchema = z.object({
  productId: z.string().trim().min(1, "Product ID is required"),
  limit: z.number().int().min(1).max(100).default(25),
});

export type AdjustStockInput = z.input<typeof adjustStockSchema>;
export type ListMovementsInput = z.input<typeof listMovementsSchema>;
