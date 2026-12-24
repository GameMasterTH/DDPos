import { z } from "zod";
import type { IngredientUnit } from "@/generated/prisma/client";
import {
  ingredientQuantitySchema,
  isWholeIngredientQuantity,
  MAX_INGREDIENT_QUANTITY,
} from "@/modules/ingredients/schema";

const INT32_MAX = 2_147_483_647;
const SUBUNITS = BigInt(1_000);
const ZERO = BigInt(0);

export const recipeYieldSchema = z.number()
  .int("จำนวนผลผลิตต้องเป็นจำนวนเต็ม")
  .min(1, "จำนวนผลผลิตต้องมากกว่า 0")
  .max(INT32_MAX, "จำนวนผลผลิตเกินขีดจำกัดที่รองรับ");
export const recipeProductIdSchema = z.string().trim().min(1, "กรุณาเลือกสินค้า").max(128);

export const recipePublishSchema = z.object({
  productId: recipeProductIdSchema,
  previousVersion: z.number().int().min(0).max(INT32_MAX),
  expectedYield: recipeYieldSchema,
  items: z.array(z.object({
    ingredientId: z.string().trim().min(1, "กรุณาเลือกวัตถุดิบ").max(128),
    quantity: ingredientQuantitySchema.refine((quantity) => quantity !== "0", {
      message: "ปริมาณวัตถุดิบต้องมากกว่า 0",
    }),
  })).min(1, "เพิ่มวัตถุดิบอย่างน้อยหนึ่งรายการ").max(100, "รองรับสูตรละไม่เกิน 100 รายการ").refine(
    (items) => new Set(items.map((item) => item.ingredientId)).size === items.length,
    { message: "วัตถุดิบแต่ละชนิดต้องอยู่เพียงหนึ่งรายการ" },
  ),
});

export type PublishRecipeInput = z.input<typeof recipePublishSchema>;

function toSubunits(quantity: string): bigint {
  const [whole, fraction = ""] = quantity.split(".");
  return BigInt(whole) * SUBUNITS + BigInt(fraction.padEnd(3, "0"));
}

function fromSubunits(quantity: bigint): string {
  const whole = quantity / SUBUNITS;
  const fraction = (quantity % SUBUNITS).toString().padStart(3, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

const maxSubunits = toSubunits(MAX_INGREDIENT_QUANTITY);

export type RecipeScaleResult =
  | { ok: true; quantities: string[] }
  | { ok: false; reason: "YIELD" }
  | { ok: false; reason: "PRECISION" | "QUANTITY"; itemIndex: number };

export function scaleRecipeQuantities(
  expectedYield: number,
  targetYield: number,
  items: readonly { quantity: string; baseUnit: IngredientUnit }[],
): RecipeScaleResult {
  if (!recipeYieldSchema.safeParse(expectedYield).success || !recipeYieldSchema.safeParse(targetYield).success) {
    return { ok: false, reason: "YIELD" };
  }

  const divisor = BigInt(expectedYield);
  const multiplier = BigInt(targetYield);
  const quantities: string[] = [];
  for (const [itemIndex, item] of items.entries()) {
    const parsed = ingredientQuantitySchema.safeParse(item.quantity);
    if (!parsed.success || parsed.data === "0") {
      return { ok: false, reason: "QUANTITY", itemIndex };
    }
    if (item.baseUnit === "PCS" && !isWholeIngredientQuantity(parsed.data)) {
      return { ok: false, reason: "PRECISION", itemIndex };
    }

    const numerator = toSubunits(parsed.data) * multiplier;
    const scaled = numerator / divisor;
    if (numerator % divisor !== ZERO || (item.baseUnit === "PCS" && scaled % SUBUNITS !== ZERO)) {
      return { ok: false, reason: "PRECISION", itemIndex };
    }
    if (scaled > maxSubunits) {
      return { ok: false, reason: "QUANTITY", itemIndex };
    }
    quantities.push(fromSubunits(scaled));
  }
  return { ok: true, quantities };
}
