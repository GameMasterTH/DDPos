import { z } from "zod";
import { MAX_SAFE_MINOR_INT32 } from "@/lib/currency";

export const MAX_INGREDIENT_QUANTITY = "999999999999999.999";
export const ingredientUnitSchema = z.enum(["G", "ML", "PCS"]);
export const ingredientUnitLabels = { G: "กรัม", ML: "มล.", PCS: "ชิ้น" } as const;

export const ingredientQuantitySchema = z.string().trim().max(32)
  .regex(/^\d+(?:\.\d{1,3})?$/, "กรอกจำนวนด้วยทศนิยมไม่เกิน 3 ตำแหน่ง")
  .transform((value) => {
    const [whole, fraction = ""] = value.split(".");
    const integer = whole.replace(/^0+(?=\d)/, "");
    const decimals = fraction.replace(/0+$/, "");
    return decimals ? `${integer}.${decimals}` : integer;
  })
  .refine((value) => value.split(".")[0].length <= 15, "จำนวนเกินขีดจำกัดที่รองรับ");

export function isWholeIngredientQuantity(quantity: string) {
  return !quantity.includes(".");
}

const id = z.string().trim().min(1).max(64);
const requestId = z.string().trim().min(8).max(128);

export const createIngredientSchema = z.object({
  code: z.string().trim().min(1, "กรอกรหัสวัตถุดิบ").max(48),
  name: z.string().trim().min(1, "กรอกชื่อวัตถุดิบ").max(120),
  baseUnit: ingredientUnitSchema,
  lowStockThreshold: ingredientQuantitySchema,
}).superRefine((value, context) => {
  if (value.baseUnit === "PCS" && !isWholeIngredientQuantity(value.lowStockThreshold)) {
    context.addIssue({ code: "custom", path: ["lowStockThreshold"], message: "หน่วยชิ้นต้องเป็นจำนวนเต็ม" });
  }
});

export const setIngredientActiveSchema = z.object({
  id,
  active: z.boolean(),
});

export const draftIngredientReceiptSchema = z.object({
  requestId,
  opening: z.boolean(),
  supplierId: id.nullable(),
  items: z.array(z.object({
    ingredientId: id,
    quantity: ingredientQuantitySchema.refine((value) => value !== "0", "จำนวนรับเข้าต้องมากกว่าศูนย์"),
    totalCostMinor: z.number().int().min(0).max(MAX_SAFE_MINOR_INT32),
    supplierLot: z.string().trim().max(120).transform((value) => value || null).nullish(),
    expiresAt: z.iso.date("วันหมดอายุไม่ถูกต้อง").nullish(),
  })).min(1, "เพิ่มวัตถุดิบอย่างน้อยหนึ่งรายการ").max(100, "รองรับเอกสารละไม่เกิน 100 รายการ"),
}).superRefine((value, context) => {
  if (value.opening === Boolean(value.supplierId)) {
    context.addIssue({
      code: "custom",
      path: ["supplierId"],
      message: value.opening ? "ยอดเปิดไม่ต้องระบุผู้จำหน่าย" : "เลือกผู้จำหน่ายสำหรับรายการรับเข้า",
    });
  }
});

export const ingredientReceiptIdSchema = z.object({ receiptId: id });
export const postIngredientReceiptSchema = ingredientReceiptIdSchema.extend({ requestId }).strict();
export const ingredientIdSchema = z.object({ ingredientId: id });

export type CreateIngredientInput = z.input<typeof createIngredientSchema>;
export type SetIngredientActiveInput = z.input<typeof setIngredientActiveSchema>;
export type DraftIngredientReceiptInput = z.input<typeof draftIngredientReceiptSchema>;
export type PostIngredientReceiptInput = z.input<typeof postIngredientReceiptSchema>;
