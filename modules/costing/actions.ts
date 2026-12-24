"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import { assertProductionWriteEnabled } from "@/lib/server/bakery";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
import { activateValuation, type Opening } from "./activation";

export async function activateValuationAction(input: Opening): Promise<ActionResult<string>> {
  try {
    const session = await requireActionPermission("production:manage");
    assertProductionWriteEnabled();
    const data = await activateValuation(db, session.user, input);
    revalidatePath("/production");
    revalidatePath("/products");
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}
