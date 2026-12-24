import { z } from "zod";
import { ingredientQuantitySchema } from "@/modules/ingredients/schema";
import { recipeYieldSchema } from "@/modules/recipes/schema";

const id = z.string().trim().min(1).max(128);
const requestId = id.min(8);
const count = z.number().int().min(0).max(2_147_483_647);
const positiveQuantity = ingredientQuantitySchema.refine((quantity) => quantity !== "0");
const lotUse = z.strictObject({
  lotId: id,
  quantity: positiveQuantity,
});

export const planBatchSchema = z.strictObject({
  requestId, recipeId: id, plannedYield: recipeYieldSchema,
});
export const startBatchSchema = z.strictObject({
  requestId, batchId: id,
  consumptions: z.array(lotUse).min(1).max(500)
    .refine((rows) => new Set(rows.map((row) => row.lotId)).size === rows.length)
    .transform((rows) => rows.sort((a, b) => a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0)),
});
export const completeBatchSchema = z.strictObject({
  requestId, batchId: id, actualYield: count, waste: count,
});
export const returnIngredientSchema = z.strictObject({
  requestId,
  batchId: id,
  originalMovementId: id,
  quantity: positiveQuantity,
  reason: z.string().trim().min(1).max(200),
});
export type PlanBatchInput = z.input<typeof planBatchSchema>;
export type StartBatchInput = z.input<typeof startBatchSchema>;
export type CompleteBatchInput = z.input<typeof completeBatchSchema>;
export type ReturnIngredientInput = z.input<typeof returnIngredientSchema>;
