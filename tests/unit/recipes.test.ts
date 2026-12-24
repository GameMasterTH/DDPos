import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertPermission } from "@/lib/server/authorization";
import type { AuthUser } from "@/lib/server/session";
import { publishRecipeAction } from "@/modules/recipes/actions";
import { recipePublishSchema, scaleRecipeQuantities } from "@/modules/recipes/schema";

const actionContext = vi.hoisted(() => ({
  actor: null as AuthUser | null,
  publishRecipe: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db", () => ({ db: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server/auth", () => ({
  requireActionPermission: async (permission: Parameters<typeof assertPermission>[1]) => {
    const actor = actionContext.actor;
    assertPermission(actor, permission);
    return { user: actor };
  },
}));
vi.mock("@/modules/recipes/service", () => ({ publishRecipe: actionContext.publishRecipe }));

const publishInput = {
  productId: "product",
  previousVersion: 0,
  expectedYield: 30,
  items: [
    { ingredientId: "flour", quantity: "180" },
    { ingredientId: "eggs", quantity: "4" },
  ],
};

describe("Recipe input", () => {
  it("rejects the same ingredient on two lines", () => {
    expect(recipePublishSchema.safeParse({
      ...publishInput,
      items: [...publishInput.items, { ingredientId: " flour ", quantity: "1" }],
    }).success).toBe(false);
  });

  it.each(["0", "-1", "1.0001", "1000000000000000", "1e-3"])(
    "rejects unsupported ingredient quantity %s",
    (quantity) => {
      expect(recipePublishSchema.safeParse({
        ...publishInput,
        items: [{ ingredientId: "flour", quantity }],
      }).success).toBe(false);
    },
  );

  it.each([0, -1, 1.5, 2_147_483_648])("rejects invalid finished yield %s", (expectedYield) => {
    expect(recipePublishSchema.safeParse({ ...publishInput, expectedYield }).success).toBe(false);
  });
});

describe("Recipe scaling", () => {
  it("scales amounts exactly in g, ml and whole pieces", () => {
    expect(scaleRecipeQuantities(30, 45, [
      { quantity: "180", baseUnit: "G" },
      { quantity: "0.002", baseUnit: "ML" },
      { quantity: "4", baseUnit: "PCS" },
    ])).toEqual({ ok: true, quantities: ["270", "0.003", "6"] });
  });

  it("uses the full precision of Decimal(18,3)", () => {
    expect(scaleRecipeQuantities(3, 1, [
      { quantity: "999999999999999.999", baseUnit: "G" },
    ])).toEqual({ ok: true, quantities: ["333333333333333.333"] });
  });

  it.each([
    { quantity: "1", baseUnit: "PCS" },
    { quantity: "0.001", baseUnit: "ML" },
  ] as const)("surfaces an unrepresentable amount for $baseUnit", (item) => {
    expect(scaleRecipeQuantities(2, 1, [item])).toEqual({ ok: false, reason: "PRECISION", itemIndex: 0 });
  });

  it("rejects quantities outside the supported scaled range", () => {
    expect(scaleRecipeQuantities(1, 2, [
      { quantity: "999999999999999.999", baseUnit: "G" },
    ])).toEqual({ ok: false, reason: "QUANTITY", itemIndex: 0 });
  });

  it.each([0, 1.5, 2_147_483_648])("rejects invalid scaled yield %s", (targetYield) => {
    expect(scaleRecipeQuantities(30, targetYield, [])).toEqual({ ok: false, reason: "YIELD" });
  });
});

describe("Publish recipe action", () => {
  beforeEach(() => {
    actionContext.actor = { id: "manager", username: "manager", role: "MANAGER" };
    vi.stubEnv("BAKERY_INGREDIENTS_ENABLED", "true");
    actionContext.publishRecipe.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("rejects a direct anonymous invocation before calling the service", async () => {
    actionContext.actor = null;
    await expect(publishRecipeAction(publishInput)).resolves.toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
    expect(actionContext.publishRecipe).not.toHaveBeenCalled();
  });

  it("rejects a direct cashier invocation before calling the service", async () => {
    actionContext.actor = { id: "cashier", username: "cashier", role: "CASHIER" };
    await expect(publishRecipeAction(publishInput)).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(actionContext.publishRecipe).not.toHaveBeenCalled();
  });

  it("rejects direct publishing by a manager when the feature is disabled", async () => {
    vi.stubEnv("BAKERY_INGREDIENTS_ENABLED", "false");
    await expect(publishRecipeAction(publishInput)).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(actionContext.publishRecipe).not.toHaveBeenCalled();
  });

  it("passes the authorized manager to the service", async () => {
    actionContext.publishRecipe.mockResolvedValue({ id: "revision", version: 1 });

    await expect(publishRecipeAction(publishInput)).resolves.toEqual({
      ok: true,
      data: { id: "revision", version: 1 },
    });
    expect(actionContext.publishRecipe).toHaveBeenCalledWith({}, actionContext.actor, publishInput);
  });
});
