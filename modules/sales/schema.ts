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
});

export type CheckoutItemInput = z.infer<typeof checkoutItemSchema>;
export type CheckoutInput = z.infer<typeof checkoutSchema>;
