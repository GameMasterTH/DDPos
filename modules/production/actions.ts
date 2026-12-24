"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import { assertProductionWriteEnabled } from "@/lib/server/bakery";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import type { CompleteBatchInput, PlanBatchInput, ReturnIngredientInput, StartBatchInput } from "./schema";
import { completeBatch, planBatch, returnIngredient, startBatch } from "./service";

async function runProductionAction<T>(
  operation: (actor: AuthUser) => Promise<T>,
  paths: string[],
): Promise<ActionResult<T>> {
  try {
    const session = await requireActionPermission("production:manage");
    assertProductionWriteEnabled();
    const result = await operation(session.user);
    revalidatePath("/production");
    for (const path of paths) revalidatePath(path);
    return { ok: true, data: result };
  } catch (error) {
    return toActionError(error);
  }
}

export async function planBatchAction(input: PlanBatchInput) {
  return runProductionAction((actor) => planBatch(db, actor, input), []);
}

export async function startBatchAction(input: StartBatchInput) {
  return runProductionAction((actor) => startBatch(db, actor, input), ["/ingredients"]);
}

export async function returnIngredientAction(input: ReturnIngredientInput) {
  return runProductionAction((actor) => returnIngredient(db, actor, input), ["/ingredients"]);
}

export async function completeBatchAction(input: CompleteBatchInput) {
  return runProductionAction((actor) => completeBatch(db, actor, input), [
    "/products", "/pos", "/dashboard", "/receiving",
  ]);
}
