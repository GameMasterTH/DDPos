"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
import type {
  CreatePromotionInput,
  SetBundleComponentsInput,
  SetPromotionActiveInput,
} from "./schema";
import {
  createPromotion,
  setBundleComponents,
  setPromotionActive,
  type BundleProductDTO,
  type PromotionDTO,
} from "./service";

function revalidatePromotionPaths(): void {
  revalidatePath("/promotions");
  revalidatePath("/pos");
  revalidatePath("/products");
}

export async function createPromotionAction(
  input: CreatePromotionInput,
): Promise<ActionResult<PromotionDTO>> {
  try {
    const session = await requireActionPermission("promotions:manage");
    const created = await createPromotion(db, session.user, input);
    revalidatePromotionPaths();
    return { ok: true, data: created };
  } catch (err) {
    return toActionError(err);
  }
}

export async function setPromotionActiveAction(
  input: SetPromotionActiveInput,
): Promise<ActionResult<PromotionDTO>> {
  try {
    const session = await requireActionPermission("promotions:manage");
    const updated = await setPromotionActive(db, session.user, input);
    revalidatePromotionPaths();
    return { ok: true, data: updated };
  } catch (err) {
    return toActionError(err);
  }
}

export async function setBundleComponentsAction(
  input: SetBundleComponentsInput,
): Promise<ActionResult<BundleProductDTO>> {
  try {
    const session = await requireActionPermission("promotions:manage");
    const updated = await setBundleComponents(db, session.user, input);
    revalidatePromotionPaths();
    return { ok: true, data: updated };
  } catch (err) {
    return toActionError(err);
  }
}
