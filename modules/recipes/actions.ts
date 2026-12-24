"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import { assertBakeryWriteEnabled } from "@/lib/server/bakery";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
import type { PublishRecipeInput } from "./schema";
import { publishRecipe, type RecipeDTO } from "./service";

export async function publishRecipeAction(input: PublishRecipeInput): Promise<ActionResult<RecipeDTO>> {
  try {
    const session = await requireActionPermission("recipes:manage");
    assertBakeryWriteEnabled();
    const revision = await publishRecipe(db, session.user, input);
    revalidatePath("/recipes");
    return { ok: true, data: revision };
  } catch (error) {
    return toActionError(error);
  }
}
