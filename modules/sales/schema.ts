import { z } from "zod";
import { MAX_SAFE_MINOR_INT32 } from "@/lib/currency";

export const checkoutItemSchema = z.object({
  productId: z.string().trim().min(1, "Product ID is required"),
  qty: z
    .number()
    .int("Quantity must be a whole number")
    .positive("Quantity must be greater than zero")
    .max(10_000, "Quantity exceeds supported limit"),
  expectedPriceMinor: z
    .number()
    .int("Expected price must be an integer in satang")
    .min(0, "Expected price cannot be negative")
    .max(MAX_SAFE_MINOR_INT32, "Expected price exceeds supported limit"),
});

export const checkoutSchema = z.object({
  requestId: z
    .string()
    .trim()
    .min(8, "Request ID is required")
    .max(128, "Request ID is too long"),
  items: z
    .array(checkoutItemSchema)
    .min(1, "Cart must contain at least one item")
    .max(100, "Cart exceeds maximum line count"),
  cashReceivedMinor: z
    .number()
    .int("Cash received must be an integer in satang")
    .min(0, "Cash received cannot be negative")
    .max(MAX_SAFE_MINOR_INT32, "Cash received exceeds supported limit"),
  expectedDiscountMinor: z
    .number()
    .int("Expected discount must be an integer in satang")
    .min(0, "Expected discount cannot be negative")
    .max(MAX_SAFE_MINOR_INT32, "Expected discount exceeds supported limit")
    .optional(),
});

export type CheckoutItemInput = z.infer<typeof checkoutItemSchema>;
export type CheckoutInput = z.infer<typeof checkoutSchema>;

const dateOnlySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format")
  .optional()
  .or(z.literal(""));

export const listSalesQuerySchema = z.object({
  invoice: z.string().trim().max(100).default(""),
  status: z.enum(["all", "COMPLETED", "VOIDED"]).default("all"),
  fromDate: dateOnlySchema.default(""),
  toDate: dateOnlySchema.default(""),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});

export const voidSaleSchema = z.object({
  fullReturnConfirmed: z.boolean().optional(),
  saleId: z.string().trim().min(1, "Sale ID is required"),
  reason: z
    .string()
    .trim()
    .min(3, "Void reason must be at least 3 characters")
    .max(300, "Void reason must be at most 300 characters"),
  refundConfirmed: z
    .boolean()
    .refine(
      (val) => val === true,
      "You must confirm that the cash refund has been handled.",
    ),
  returnValues: z.array(z.strictObject({
    productId: z.string().trim().min(1).max(128),
    valueMinor: z.number().int().nonnegative().max(MAX_SAFE_MINOR_INT32),
  })).max(100 * 30).refine(
    values => new Set(values.map(({ productId }) => productId)).size === values.length,
    "Enter one return cost per physical SKU.",
  ).optional(),
});

export type ListSalesQuery = z.input<typeof listSalesQuerySchema>;
export type VoidSaleInput = z.input<typeof voidSaleSchema>;
