import { z } from "zod";
import { MAX_SAFE_MINOR_INT32 } from "@/lib/currency";

export const MAX_STOCK_RECEIPT_QTY = 1_000_000;
export const MAX_STOCK_RECEIPT_LINE_TOTAL_MINOR = MAX_SAFE_MINOR_INT32 * MAX_STOCK_RECEIPT_QTY;

export const createSupplierSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Supplier name is required")
    .max(120, "Supplier name must be at most 120 characters"),
  contactName: z
    .string()
    .trim()
    .max(120, "Contact name must be at most 120 characters")
    .default(""),
  phone: z
    .string()
    .trim()
    .max(40, "Phone must be at most 40 characters")
    .default(""),
  note: z
    .string()
    .trim()
    .max(300, "Note must be at most 300 characters")
    .default(""),
});

export const setSupplierActiveSchema = z.object({
  id: z.string().trim().min(1, "Supplier ID is required"),
  active: z.boolean(),
});

export const stockReceiptItemInputSchema = z.object({
  productId: z.string().trim().min(1, "Product ID is required"),
  qty: z
    .number()
    .int("Quantity must be a whole number")
    .positive("Quantity must be greater than zero")
    .max(MAX_STOCK_RECEIPT_QTY, "Quantity exceeds supported limit"),
  unitCostMinor: z
    .number()
    .int("Unit cost must be an integer in satang")
    .min(0, "Unit cost cannot be negative")
    .max(MAX_SAFE_MINOR_INT32, "Unit cost exceeds supported limit")
    .nullable()
    .optional(),
  totalCostMinor: z
    .number()
    .int("Total cost must be an integer in satang")
    .min(0, "Total cost cannot be negative")
    .max(MAX_STOCK_RECEIPT_LINE_TOTAL_MINOR, "Total cost exceeds supported limit")
    .nullable()
    .optional(),
}).refine(item => item.totalCostMinor == null || item.unitCostMinor == null, {
  message: "Provide total cost or unit cost.",
  path: ["totalCostMinor"],
});

export const createStockReceiptDraftSchema = z.object({
  requestId: z
    .string()
    .trim()
    .min(8, "Request ID must be at least 8 characters")
    .max(128, "Request ID must be at most 128 characters"),
  receiptNo: z
    .string()
    .trim()
    .min(1, "Receipt number is required")
    .max(64, "Receipt number must be at most 64 characters"),
  supplierId: z.string().trim().min(1).nullable().optional(),
  note: z
    .string()
    .trim()
    .max(300, "Note must be at most 300 characters")
    .default(""),
  items: z
    .array(stockReceiptItemInputSchema)
    .min(1, "At least one item is required")
    .max(100, "A receipt can contain at most 100 items"),
});

export const stockReceiptIdSchema = z.object({
  receiptId: z.string().trim().min(1, "Receipt ID is required"),
});

export type CreateSupplierInput = z.input<typeof createSupplierSchema>;
export type SetSupplierActiveInput = z.input<typeof setSupplierActiveSchema>;
export type StockReceiptItemInput = z.input<typeof stockReceiptItemInputSchema>;
export type CreateStockReceiptDraftInput = z.input<
  typeof createStockReceiptDraftSchema
>;
export type StockReceiptIdInput = z.input<typeof stockReceiptIdSchema>;
