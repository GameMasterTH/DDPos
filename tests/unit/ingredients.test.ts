import { beforeEach, describe, expect, it, vi } from "vitest";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import {
  cancelIngredientReceiptAction,
  createIngredientAction,
  createIngredientReceiptDraftAction,
  postIngredientReceiptAction,
  reconcileIngredientAction,
  setIngredientActiveAction,
} from "@/modules/ingredients/actions";
import {
  createIngredientSchema,
  draftIngredientReceiptSchema,
  ingredientQuantitySchema,
} from "@/modules/ingredients/schema";

const context = vi.hoisted(() => ({
  actor: null as AuthUser | null,
  enabled: true,
  operation: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server/db", () => ({ db: {} }));
vi.mock("@/lib/server/bakery", () => ({
  assertBakeryWriteEnabled: () => {
    if (!context.enabled) throw new AppError("FORBIDDEN", "Bakery is disabled.");
  },
}));
vi.mock("@/lib/server/auth", () => ({
  requireActionPermission: async (permission: Parameters<typeof assertPermission>[1]) => {
    const actor = context.actor;
    assertPermission(actor, permission);
    return { user: actor };
  },
}));
vi.mock("@/modules/ingredients/service", () => ({
  cancelIngredientReceipt: context.operation,
  createIngredient: context.operation,
  createIngredientReceiptDraft: context.operation,
  postIngredientReceipt: context.operation,
  reconcileIngredient: context.operation,
  setIngredientActive: context.operation,
}));

describe("D-01 ingredient inputs", () => {
  it.each([["1.230", "1.23"], ["000.001", "0.001"], ["999999999999999.999", "999999999999999.999"]])(
    "normalizes an exact quantity %s",
    (input, expected) => expect(ingredientQuantitySchema.parse(input)).toBe(expected),
  );

  it.each(["0.0001", "1.0000", "-1", "1e-3", "1000000000000000", ""])(
    "rejects unsupported quantity %s",
    (input) => expect(ingredientQuantitySchema.safeParse(input).success).toBe(false),
  );

  it("rejects a fractional alert threshold in pieces", () => {
    expect(createIngredientSchema.safeParse({
      code: "EGG", name: "ไข่", baseUnit: "PCS", lowStockThreshold: "0.1",
    }).success).toBe(false);
  });

  it("requires an explicit line value, positive quantity, and a valid labelled expiry", () => {
    const input = {
      requestId: "opening-fixture",
      supplierId: null,
      opening: true,
      items: [{ ingredientId: "flour", quantity: "5.025", totalCostMinor: 0, expiresAt: "2028-02-29" }],
    };
    expect(draftIngredientReceiptSchema.safeParse(input).success).toBe(true);
    for (const changed of [
      { quantity: "0" }, { totalCostMinor: undefined }, { totalCostMinor: 1.5 }, { expiresAt: "2027-02-29" },
    ]) {
      expect(draftIngredientReceiptSchema.safeParse({
        ...input,
        items: [{ ...input.items[0], ...changed }],
      }).success).toBe(false);
    }
  });
});

describe("Direct ingredient actions", () => {
  const readInput = { ingredientId: "flour" };
  const postInput = { receiptId: "draft", requestId: "fixture-post" };
  const calls = [
    () => createIngredientAction({ code: "FLOUR", name: "Flour", baseUnit: "G", lowStockThreshold: "1" }),
    () => setIngredientActiveAction({ id: "flour", active: false }),
    () => createIngredientReceiptDraftAction({
      requestId: "fixture-draft", supplierId: null, opening: true,
      items: [{ ...readInput, quantity: "8", totalCostMinor: 2 }],
    }),
    () => postIngredientReceiptAction(postInput),
    () => cancelIngredientReceiptAction({ receiptId: postInput.receiptId }),
    () => reconcileIngredientAction(readInput),
  ];

  beforeEach(() => {
    context.actor = { id: "manager", username: "manager", role: "MANAGER" };
    context.enabled = true;
    context.operation.mockReset();
  });

  it.each([
    [null, true, "UNAUTHENTICATED"],
    [{ id: "cashier", username: "cashier", role: "CASHIER" }, true, "FORBIDDEN"],
    [{ id: "manager", username: "manager", role: "MANAGER" }, false, "FORBIDDEN"],
  ] as const)("gates reads and writes for actor %j with feature state %s", async (actor, enabled, code) => {
    context.actor = actor;
    context.enabled = enabled;
    await Promise.all(calls.map((call) => expect(call()).resolves.toMatchObject({ ok: false, code })));
    expect(context.operation).not.toHaveBeenCalled();
  });

  it("passes the authorized manager and request data to receipt posting", async () => {
    context.operation.mockResolvedValue({ id: "draft", status: "RECEIVED" });
    await expect(postIngredientReceiptAction(postInput)).resolves.toEqual({
      ok: true, data: { id: "draft", status: "RECEIVED" },
    });
    expect(context.operation).toHaveBeenCalledWith({}, context.actor, postInput);
  });
});
