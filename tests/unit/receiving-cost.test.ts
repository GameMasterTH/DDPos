import { describe, expect, it } from "vitest";
import { stockReceiptItemInputSchema } from "@/modules/suppliers/schema";

const item = { productId: "cake", qty: 3 };

describe("stock receipt costs", () => {
  it("accepts the actual cost of three units for ฿100 without deriving a unit price", () => {
    expect(stockReceiptItemInputSchema.parse({ ...item, totalCostMinor: 10_000 }))
      .toEqual({ ...item, totalCostMinor: 10_000 });
  });

  it.each([-1, 1.25, Number.MAX_SAFE_INTEGER])("rejects invalid total cost %s", totalCostMinor => {
    expect(stockReceiptItemInputSchema.safeParse({ ...item, totalCostMinor }).success).toBe(false);
  });

  it("rejects supplying both total cost and unit cost, including zero", () => {
    expect(stockReceiptItemInputSchema.safeParse({ ...item, totalCostMinor: 0, unitCostMinor: 0 }).success)
      .toBe(false);
  });

  it("preserves a legacy unit cost and accepts an unknown cost in a draft", () => {
    expect(stockReceiptItemInputSchema.parse({ ...item, unitCostMinor: 33 })).toEqual({ ...item, unitCostMinor: 33 });
    expect(stockReceiptItemInputSchema.parse(item)).toEqual(item);
  });
});
