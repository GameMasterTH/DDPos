import { z } from "zod";

export const createPromotionSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Promotion name is required")
      .max(120, "Promotion name must be at most 120 characters"),
    type: z.enum(["BUY_X_GET_Y", "PERCENT_DISCOUNT"]),
    productId: z.string().trim().min(1).nullable().optional(),
    buyQty: z
      .number()
      .int("Buy quantity must be a whole number")
      .positive("Buy quantity must be greater than zero")
      .nullable()
      .optional(),
    freeQty: z
      .number()
      .int("Free quantity must be a whole number")
      .positive("Free quantity must be greater than zero")
      .nullable()
      .optional(),
    discountBps: z
      .number()
      .int("Discount basis points must be a whole number")
      .min(1, "Discount must be at least 1 basis point (0.01%)")
      .max(10000, "Discount cannot exceed 10000 basis points (100%)")
      .nullable()
      .optional(),
    maxApplications: z
      .number()
      .int("Max applications must be a whole number")
      .positive("Max applications must be greater than zero")
      .nullable()
      .optional(),
    startsAt: z.string().nullable().optional(),
    endsAt: z.string().nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === "BUY_X_GET_Y") {
      if (data.buyQty === undefined || data.buyQty === null || data.buyQty <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["buyQty"],
          message: "Buy quantity is required for BUY_X_GET_Y promotions.",
        });
      }
      if (
        data.freeQty === undefined ||
        data.freeQty === null ||
        data.freeQty <= 0
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["freeQty"],
          message: "Free quantity is required for BUY_X_GET_Y promotions.",
        });
      }
    }

    if (data.type === "PERCENT_DISCOUNT") {
      if (
        data.discountBps === undefined ||
        data.discountBps === null ||
        data.discountBps < 1 ||
        data.discountBps > 10000
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["discountBps"],
          message:
            "Discount basis points (1..10000) are required for PERCENT_DISCOUNT promotions.",
        });
      }
    }

    let startMs: number | null = null;
    if (data.startsAt !== undefined && data.startsAt !== null && data.startsAt !== "") {
      const parsed = Date.parse(data.startsAt);
      if (Number.isNaN(parsed)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["startsAt"],
          message: "Start date must be a valid ISO date string.",
        });
      } else {
        startMs = parsed;
      }
    }

    let endMs: number | null = null;
    if (data.endsAt !== undefined && data.endsAt !== null && data.endsAt !== "") {
      const parsed = Date.parse(data.endsAt);
      if (Number.isNaN(parsed)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["endsAt"],
          message: "End date must be a valid ISO date string.",
        });
      } else {
        endMs = parsed;
      }
    }

    if (startMs !== null && endMs !== null && startMs > endMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endsAt"],
        message: "End date must be on or after start date.",
      });
    }
  });

export const setPromotionActiveSchema = z.object({
  id: z.string().trim().min(1, "Promotion ID is required"),
  active: z.boolean(),
});

export const setBundleComponentsSchema = z.object({
  bundleProductId: z.string().trim().min(1, "Bundle product ID is required"),
  components: z
    .array(
      z.object({
        componentProductId: z
          .string()
          .trim()
          .min(1, "Component product ID is required"),
        qty: z
          .number()
          .int("Quantity must be a whole number")
          .positive("Quantity must be greater than zero")
          .max(1000, "Quantity must be at most 1000"),
      }),
    )
    .min(1, "At least one bundle component is required")
    .max(30, "A bundle can contain at most 30 components"),
});

export type CreatePromotionInput = z.input<typeof createPromotionSchema>;
export type SetPromotionActiveInput = z.input<typeof setPromotionActiveSchema>;
export type SetBundleComponentsInput = z.input<typeof setBundleComponentsSchema>;
