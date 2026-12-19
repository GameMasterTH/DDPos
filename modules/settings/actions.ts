"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
import { updateStoreSettings, type StoreSettingsDTO } from "./service";

export async function updateStoreSettingsAction(input: {
  storeName: string;
  address: string;
  contact: string;
  receiptFooter: string;
  timezone: string;
  currency: string;
}): Promise<ActionResult<StoreSettingsDTO>> {
  try {
    const session = await requireActionPermission("settings:manage");
    const updated = await updateStoreSettings(db, session.user, input);
    revalidatePath("/settings");
    revalidatePath("/pos");
    return { ok: true, data: updated };
  } catch (err) {
    return toActionError(err);
  }
}
