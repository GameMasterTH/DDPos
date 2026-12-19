export type PromotionTypeValue = "BUY_X_GET_Y" | "PERCENT_DISCOUNT";

export interface PromotionRuleInput {
  id: string;
  name: string;
  type: PromotionTypeValue;
  productId: string | null;
  buyQty: number | null;
  freeQty: number | null;
  discountBps: number | null;
  maxApplications: number | null;
  version: number;
  active: boolean;
  startsAt: string | Date | null;
  endsAt: string | Date | null;
}

export interface CartPricingLineInput {
  productId: string;
  unitPriceMinor: number;
  qty: number;
}

export interface AppliedPromotionDiscount {
  promotionId: string;
  promotionNameSnapshot: string;
  promotionType: PromotionTypeValue;
  ruleVersion: number;
  productId: string;
  discountMinor: number;
  ruleSnapshot: Record<string, unknown>;
}

export interface EvaluatedCartPricing {
  grossTotalMinor: number;
  discountTotalMinor: number;
  netTotalMinor: number;
  lineDiscounts: Record<string, number>;
  lineNetTotals: Record<string, number>;
  appliedDiscounts: AppliedPromotionDiscount[];
}

function isPromotionEligibleAt(
  promotion: PromotionRuleInput,
  nowMs: number,
): boolean {
  if (!promotion.active) {
    return false;
  }

  if (promotion.startsAt !== null) {
    const startMs = new Date(promotion.startsAt).getTime();
    if (Number.isNaN(startMs) || startMs > nowMs) {
      return false;
    }
  }

  if (promotion.endsAt !== null) {
    const endMs = new Date(promotion.endsAt).getTime();
    if (Number.isNaN(endMs) || endMs < nowMs) {
      return false;
    }
  }

  return true;
}

function computePromotionDiscount(
  promotion: PromotionRuleInput,
  unitPriceMinor: number,
  qty: number,
  lineTotalMinor: number,
): { discountMinor: number; ruleSnapshot: Record<string, unknown> } {
  if (qty <= 0 || unitPriceMinor <= 0 || lineTotalMinor <= 0) {
    return { discountMinor: 0, ruleSnapshot: {} };
  }

  if (promotion.type === "BUY_X_GET_Y") {
    const buyQty = promotion.buyQty;
    const freeQty = promotion.freeQty;
    if (
      buyQty === null ||
      freeQty === null ||
      !Number.isInteger(buyQty) ||
      !Number.isInteger(freeQty) ||
      buyQty <= 0 ||
      freeQty <= 0
    ) {
      return { discountMinor: 0, ruleSnapshot: {} };
    }

    const groupSize = buyQty + freeQty;
    const rawApplications = Math.floor(qty / groupSize);
    const applications =
      promotion.maxApplications !== null && promotion.maxApplications > 0
        ? Math.min(rawApplications, promotion.maxApplications)
        : rawApplications;

    const rawDiscount = applications * freeQty * unitPriceMinor;
    const discountMinor = Math.max(0, Math.min(rawDiscount, lineTotalMinor));

    return {
      discountMinor,
      ruleSnapshot: {
        type: promotion.type,
        productId: promotion.productId,
        buyQty,
        freeQty,
        maxApplications: promotion.maxApplications,
        applications,
        unitPriceMinor,
        qty,
      },
    };
  }

  if (promotion.type === "PERCENT_DISCOUNT") {
    const discountBps = promotion.discountBps;
    if (
      discountBps === null ||
      !Number.isInteger(discountBps) ||
      discountBps < 1 ||
      discountBps > 10000
    ) {
      return { discountMinor: 0, ruleSnapshot: {} };
    }

    const rawDiscount = Math.floor((lineTotalMinor * discountBps + 5000) / 10000);
    const discountMinor = Math.max(0, Math.min(rawDiscount, lineTotalMinor));

    return {
      discountMinor,
      ruleSnapshot: {
        type: promotion.type,
        productId: promotion.productId,
        discountBps,
        lineTotalMinor,
        unitPriceMinor,
        qty,
      },
    };
  }

  return { discountMinor: 0, ruleSnapshot: {} };
}

export function evaluatePromotionsForCart(
  items: CartPricingLineInput[],
  promotions: PromotionRuleInput[],
  now: Date = new Date(),
): EvaluatedCartPricing {
  const nowMs = now.getTime();
  const eligiblePromotions = promotions.filter((promo) =>
    isPromotionEligibleAt(promo, nowMs),
  );

  // Aggregate by productId so lineDiscounts/lineNetTotals invariants always hold.
  const aggregated = new Map<
    string,
    { productId: string; unitPriceMinor: number; qty: number; lineTotalMinor: number }
  >();

  for (const item of items) {
    if (item.qty <= 0 || item.unitPriceMinor < 0) {
      continue;
    }
    const lineTotal = item.unitPriceMinor * item.qty;
    const existing = aggregated.get(item.productId);
    if (existing) {
      existing.qty += item.qty;
      existing.lineTotalMinor += lineTotal;
    } else {
      aggregated.set(item.productId, {
        productId: item.productId,
        unitPriceMinor: item.unitPriceMinor,
        qty: item.qty,
        lineTotalMinor: lineTotal,
      });
    }
  }

  let grossTotalMinor = 0;
  let discountTotalMinor = 0;
  const lineDiscounts: Record<string, number> = {};
  const lineNetTotals: Record<string, number> = {};
  const appliedDiscounts: AppliedPromotionDiscount[] = [];

  for (const line of aggregated.values()) {
    grossTotalMinor += line.lineTotalMinor;

    let bestPromo: PromotionRuleInput | null = null;
    let bestDiscountMinor = 0;
    let bestRuleSnapshot: Record<string, unknown> = {};

    for (const promo of eligiblePromotions) {
      if (promo.productId !== null && promo.productId !== line.productId) {
        continue;
      }

      const candidate = computePromotionDiscount(
        promo,
        line.unitPriceMinor,
        line.qty,
        line.lineTotalMinor,
      );

      if (candidate.discountMinor <= 0) {
        continue;
      }

      if (
        bestPromo === null ||
        candidate.discountMinor > bestDiscountMinor ||
        (candidate.discountMinor === bestDiscountMinor &&
          promo.id.localeCompare(bestPromo.id) < 0)
      ) {
        bestPromo = promo;
        bestDiscountMinor = candidate.discountMinor;
        bestRuleSnapshot = candidate.ruleSnapshot;
      }
    }

    const clampedDiscount = Math.max(
      0,
      Math.min(bestDiscountMinor, line.lineTotalMinor),
    );
    lineDiscounts[line.productId] = clampedDiscount;
    lineNetTotals[line.productId] = line.lineTotalMinor - clampedDiscount;
    discountTotalMinor += clampedDiscount;

    if (bestPromo !== null && clampedDiscount > 0) {
      appliedDiscounts.push({
        promotionId: bestPromo.id,
        promotionNameSnapshot: bestPromo.name,
        promotionType: bestPromo.type,
        ruleVersion: bestPromo.version,
        productId: line.productId,
        discountMinor: clampedDiscount,
        ruleSnapshot: bestRuleSnapshot,
      });
    }
  }

  const netTotalMinor = Math.max(0, grossTotalMinor - discountTotalMinor);

  return {
    grossTotalMinor,
    discountTotalMinor,
    netTotalMinor,
    lineDiscounts,
    lineNetTotals,
    appliedDiscounts,
  };
}
