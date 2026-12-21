"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import type { AuthUser } from "@/lib/server/session";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
import {
  saveCategory, setCategoryActive,
  type CategoryDTO, type CategoryInput, type CategoryStatusInput,
} from "./service";

async function mutate<T>(
  input: T,
  operation: (dbClient: typeof db, user: AuthUser, value: T) => Promise<CategoryDTO>,
): Promise<ActionResult<CategoryDTO>> {
  try {
    const session = await requireActionPermission("products:manage");
    const data = await operation(db, session.user, input);
    for (const path of ["/products", "/pos", "/dashboard", "/receiving", "/reports", "/promotions"]) {
      revalidatePath(path);
    }
    return { ok: true, data };
  } catch (error) {
    return toActionError(error);
  }
}

export async function saveCategoryAction(input: CategoryInput) {
  return mutate(input, saveCategory);
}

export async function setCategoryActiveAction(input: CategoryStatusInput) {
  return mutate(input, setCategoryActive);
}
