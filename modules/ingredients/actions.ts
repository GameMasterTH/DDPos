"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import { assertBakeryWriteEnabled } from "@/lib/server/bakery";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import type {
  CreateIngredientInput,
  DraftIngredientReceiptInput,
  PostIngredientReceiptInput,
  SetIngredientActiveInput,
} from "./schema";
import {
  cancelIngredientReceipt,
  createIngredient,
  createIngredientReceiptDraft,
  postIngredientReceipt,
  reconcileIngredient,
  setIngredientActive,
} from "./service";

async function runIngredientAction<T>(
  operation: (actor: AuthUser) => Promise<T>,
  writes = true,
): Promise<ActionResult<T>> {
  try {
    const session = await requireActionPermission("ingredients:manage");
    assertBakeryWriteEnabled();
    const data = await operation(session.user);
    if (writes) {
      revalidatePath("/ingredients");
      revalidatePath("/recipes");
    }
    return { ok: true, data };
  } catch (error) {
    return toActionError(error);
  }
}

export async function createIngredientAction(input: CreateIngredientInput) {
  return runIngredientAction((actor) => createIngredient(db, actor, input));
}

export async function setIngredientActiveAction(input: SetIngredientActiveInput) {
  return runIngredientAction((actor) => setIngredientActive(db, actor, input));
}

export async function createIngredientReceiptDraftAction(input: DraftIngredientReceiptInput) {
  return runIngredientAction((actor) => createIngredientReceiptDraft(db, actor, input));
}

export async function postIngredientReceiptAction(input: PostIngredientReceiptInput) {
  return runIngredientAction((actor) => postIngredientReceipt(db, actor, input));
}

export async function cancelIngredientReceiptAction(input: { receiptId: string }) {
  return runIngredientAction((actor) => cancelIngredientReceipt(db, actor, input));
}

export async function reconcileIngredientAction(input: { ingredientId: string }) {
  return runIngredientAction((actor) => reconcileIngredient(db, actor, input), false);
}
