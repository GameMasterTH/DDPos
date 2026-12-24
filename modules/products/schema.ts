import { z } from "zod";
import { MAX_SAFE_MINOR_INT32 } from "@/lib/currency";

export const listProductsQuerySchema = z.object({
  search: z.string().trim().max(100).default(""),
  activeFilter: z.enum(["all", "active", "inactive"]).default("all"),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});

const unitNameSchema = z
  .string()
  .trim()
  .min(1, "Unit name is required")
  .max(32, "Unit name must be at most 32 characters")
  .default("pcs");

const variantGroupSchema = z
  .string()
  .trim()
  .max(80, "Variant group must be at most 80 characters")
  .nullable()
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    return val === null || val === "" ? null : val;
  });

const lowStockThresholdSchema = z
  .number()
  .int("Low stock threshold must be a whole number")
  .min(0, "Low stock threshold cannot be negative")
  .max(1_000_000, "Low stock threshold exceeds supported limit")
  .default(5);

const imageUrlSchema = z
  .string()
  .trim()
  .max(500, "Image URL must be at most 500 characters")
  .nullable()
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    return val === null || val === "" ? null : val;
  })
  .refine(
    (val) => {
      if (val === undefined || val === null) return true;
      return (
        val.startsWith("/api/products/image/") ||
        val.startsWith("/") ||
        val.startsWith("https://") ||
        val.startsWith("http://")
      );
    },
    { message: "Image URL must be a valid http(s) URL or uploaded image path." },
  );

export const createProductSchema = z.object({
  sku: z
    .string()
    .trim()
    .min(1, "SKU is required")
    .max(64, "SKU must be at most 64 characters"),
  name: z
    .string()
    .trim()
    .min(1, "Product name is required")
    .max(120, "Product name must be at most 120 characters"),
  categoryId: z.string().trim().min(1, "Category is required").max(128),
  priceMinor: z
    .number()
    .int("Price must be an integer in satang")
    .min(0, "Price cannot be negative")
    .max(MAX_SAFE_MINOR_INT32, "Price exceeds supported limit"),
  openingValueMinor: z.number().int().nonnegative().optional(),
  openingStock: z
    .number()
    .int("Opening stock must be a whole number")
    .min(0, "Opening stock cannot be negative")
    .max(1_000_000, "Opening stock exceeds supported limit")
    .default(0),
  unitName: unitNameSchema,
  variantGroup: variantGroupSchema,
  lowStockThreshold: lowStockThresholdSchema,
  imageUrl: imageUrlSchema,
});

export const updateProductSchema = z.object({
  id: z.string().trim().min(1, "Product ID is required"),
  sku: z
    .string()
    .trim()
    .min(1, "SKU is required")
    .max(64, "SKU must be at most 64 characters"),
  name: z
    .string()
    .trim()
    .min(1, "Product name is required")
    .max(120, "Product name must be at most 120 characters"),
  categoryId: z.string().trim().min(1, "Category is required").max(128),
  priceMinor: z
    .number()
    .int("Price must be an integer in satang")
    .min(0, "Price cannot be negative")
    .max(MAX_SAFE_MINOR_INT32, "Price exceeds supported limit"),
  unitName: unitNameSchema,
  variantGroup: variantGroupSchema,
  lowStockThreshold: lowStockThresholdSchema,
  imageUrl: imageUrlSchema,
});

export const setProductActiveSchema = z.object({
  id: z.string().trim().min(1, "Product ID is required"),
  active: z.boolean(),
});

export const lookupProductBySkuSchema = z.object({
  sku: z
    .string()
    .trim()
    .min(1, "SKU is required")
    .max(64, "SKU must be at most 64 characters"),
});

export type ListProductsQuery = z.input<typeof listProductsQuerySchema>;
export type CreateProductInput = z.input<typeof createProductSchema>;
export type UpdateProductInput = z.input<typeof updateProductSchema>;
export type SetProductActiveInput = z.input<typeof setProductActiveSchema>;
export type LookupProductBySkuInput = z.input<typeof lookupProductBySkuSchema>;
