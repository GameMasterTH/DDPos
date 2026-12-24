import { describe, expect, it } from "vitest";
import { allocateCost } from "@/modules/costing/calculator";

describe("lot valuation in integer satang", () => {
  it("rounds half up and conserves residual satang through repeated withdrawals", () => {
    const value = BigInt(101);
    const first = allocateCost(value, BigInt(1), BigInt(2));
    expect(first).toBe(BigInt(51));
    expect(allocateCost(value - first, BigInt(1), BigInt(1))).toBe(BigInt(50));
    expect(allocateCost(BigInt(1), BigInt(1), BigInt(3))).toBe(BigInt(0));
  });
  it("attributes exact partial use and full depletion without losing precision", () => {
    expect(allocateCost(BigInt(2005), BigInt(6000), BigInt(10025))).toBe(BigInt(1200));
    const amount = BigInt("999999999999999999");
    expect(allocateCost(BigInt(2147483647), amount, amount)).toBe(BigInt(2147483647));
    expect(allocateCost(BigInt(0), BigInt(1), amount)).toBe(BigInt(0));
  });
  it("rejects negative cost, empty or excessive use", () => {
    for (const [value, used, available] of [[-1, 1, 1], [1, 0, 1], [1, 2, 1], [1, 1, 0]]) {
      expect(() => allocateCost(BigInt(value), BigInt(used), BigInt(available))).toThrow();
    }
  });
});
