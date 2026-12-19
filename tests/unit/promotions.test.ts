import { describe, expect, it } from "vitest";
import { evaluatePromotionsForCart } from "@/modules/promotions/engine";

const NOW = new Date("2026-06-15T10:00:00.000Z");

describe("Promotions calculation engine", () => {
  it("applies Buy-4-Get-1 discount correctly for qty 4, 5, and 10 on a ฿100 SKU", () => {
    const promo = {
      id: "promo-b4g1",
      name: "Buy 4 Get 1 Free",
      type: "BUY_X_GET_Y" as const,
      productId: "prod-cake",
      buyQty: 4,
      freeQty: 1,
      discountBps: null,
      maxApplications: null,
      version: 1,
      active: true,
      startsAt: null,
      endsAt: null,
    };

    const qty4 = evaluatePromotionsForCart(
      [{ productId: "prod-cake", unitPriceMinor: 10000, qty: 4 }],
      [promo],
      NOW,
    );
    expect(qty4.grossTotalMinor).toBe(40000);
    expect(qty4.discountTotalMinor).toBe(0);
    expect(qty4.netTotalMinor).toBe(40000);
    expect(qty4.appliedDiscounts).toHaveLength(0);

    const qty5 = evaluatePromotionsForCart(
      [{ productId: "prod-cake", unitPriceMinor: 10000, qty: 5 }],
      [promo],
      NOW,
    );
    expect(qty5.grossTotalMinor).toBe(50000);
    expect(qty5.discountTotalMinor).toBe(10000);
    expect(qty5.netTotalMinor).toBe(40000);
    expect(qty5.appliedDiscounts).toHaveLength(1);
    expect(qty5.appliedDiscounts[0]?.discountMinor).toBe(10000);

    const qty10 = evaluatePromotionsForCart(
      [{ productId: "prod-cake", unitPriceMinor: 10000, qty: 10 }],
      [promo],
      NOW,
    );
    expect(qty10.grossTotalMinor).toBe(100000);
    expect(qty10.discountTotalMinor).toBe(20000);
    expect(qty10.netTotalMinor).toBe(80000);
    expect(qty10.appliedDiscounts).toHaveLength(1);
    expect(qty10.appliedDiscounts[0]?.discountMinor).toBe(20000);
  });

  it("does not stack promotions on the same SKU and picks only the single highest discount", () => {
    const buy4Get1 = {
      id: "promo-b4g1",
      name: "Buy 4 Get 1",
      type: "BUY_X_GET_Y" as const,
      productId: "prod-cake",
      buyQty: 4,
      freeQty: 1,
      discountBps: null,
      maxApplications: null,
      version: 1,
      active: true,
      startsAt: null,
      endsAt: null,
    };
    const tenPercent = {
      id: "promo-10pct",
      name: "10% Off",
      type: "PERCENT_DISCOUNT" as const,
      productId: "prod-cake",
      buyQty: null,
      freeQty: null,
      discountBps: 1000,
      maxApplications: null,
      version: 1,
      active: true,
      startsAt: null,
      endsAt: null,
    };

    // For qty 5 at ฿100: gross = 50000. Buy-4-Get-1 = 10000 discount, 10% = 5000 discount.
    const result = evaluatePromotionsForCart(
      [{ productId: "prod-cake", unitPriceMinor: 10000, qty: 5 }],
      [tenPercent, buy4Get1],
      NOW,
    );
    expect(result.grossTotalMinor).toBe(50000);
    expect(result.discountTotalMinor).toBe(10000);
    expect(result.netTotalMinor).toBe(40000);
    expect(result.appliedDiscounts).toHaveLength(1);
    expect(result.appliedDiscounts[0]?.promotionId).toBe("promo-b4g1");

    // For qty 4 at ฿100: gross = 40000. Buy-4-Get-1 = 0 discount, 10% = 4000 discount.
    const resultQty4 = evaluatePromotionsForCart(
      [{ productId: "prod-cake", unitPriceMinor: 10000, qty: 4 }],
      [buy4Get1, tenPercent],
      NOW,
    );
    expect(resultQty4.discountTotalMinor).toBe(4000);
    expect(resultQty4.netTotalMinor).toBe(36000);
    expect(resultQty4.appliedDiscounts).toHaveLength(1);
    expect(resultQty4.appliedDiscounts[0]?.promotionId).toBe("promo-10pct");
  });

  it("ignores expired (endsAt in past) and future (startsAt in future) promotions", () => {
    const expired = {
      id: "promo-expired",
      name: "Expired Promo",
      type: "PERCENT_DISCOUNT" as const,
      productId: "prod-cake",
      buyQty: null,
      freeQty: null,
      discountBps: 2000,
      maxApplications: null,
      version: 1,
      active: true,
      startsAt: new Date("2026-06-01T00:00:00.000Z"),
      endsAt: new Date("2026-06-15T09:59:59.000Z"),
    };
    const future = {
      id: "promo-future",
      name: "Future Promo",
      type: "PERCENT_DISCOUNT" as const,
      productId: "prod-cake",
      buyQty: null,
      freeQty: null,
      discountBps: 3000,
      maxApplications: null,
      version: 1,
      active: true,
      startsAt: new Date("2026-06-15T10:00:01.000Z"),
      endsAt: null,
    };

    const result = evaluatePromotionsForCart(
      [{ productId: "prod-cake", unitPriceMinor: 10000, qty: 2 }],
      [expired, future],
      NOW,
    );
    expect(result.grossTotalMinor).toBe(20000);
    expect(result.discountTotalMinor).toBe(0);
    expect(result.netTotalMinor).toBe(20000);
    expect(result.appliedDiscounts).toHaveLength(0);
  });

  it("rounds PERCENT_DISCOUNT basis-point math using integer half-up rounding", () => {
    const tenPct = {
      id: "promo-10pct",
      name: "10% Off",
      type: "PERCENT_DISCOUNT" as const,
      productId: "prod-a",
      buyQty: null,
      freeQty: null,
      discountBps: 1000,
      maxApplications: null,
      version: 1,
      active: true,
      startsAt: null,
      endsAt: null,
    };

    const r10 = evaluatePromotionsForCart(
      [{ productId: "prod-a", unitPriceMinor: 10000, qty: 1 }],
      [tenPct],
      NOW,
    );
    expect(r10.discountTotalMinor).toBe(1000);
    expect(r10.netTotalMinor).toBe(9000);

    const oddBps = {
      id: "promo-333bps",
      name: "3.33% Off",
      type: "PERCENT_DISCOUNT" as const,
      productId: "prod-b",
      buyQty: null,
      freeQty: null,
      discountBps: 333,
      maxApplications: null,
      version: 1,
      active: true,
      startsAt: null,
      endsAt: null,
    };

    // 1006 * 333 / 10000 = 33.4998 -> 33
    const roundDown = evaluatePromotionsForCart(
      [{ productId: "prod-b", unitPriceMinor: 1006, qty: 1 }],
      [oddBps],
      NOW,
    );
    expect(roundDown.discountTotalMinor).toBe(33);
    expect(roundDown.netTotalMinor).toBe(973);

    // 1007 * 333 / 10000 = 33.5331 -> 34 (half-up)
    const roundUp = evaluatePromotionsForCart(
      [{ productId: "prod-b", unitPriceMinor: 1007, qty: 1 }],
      [oddBps],
      NOW,
    );
    expect(roundUp.discountTotalMinor).toBe(34);
    expect(roundUp.netTotalMinor).toBe(973);
  });
});
