"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
import { getSaleReceipt, getVoidReturnValueRequirements, voidSale, type VoidReturnValueRequirement } from "./queries";
import type { VoidSaleInput } from "./schema";
import { checkoutSale, type ReceiptDTO } from "./service";

export async function checkoutSaleAction(input: {
  requestId: string;
  items: Array<{
    productId: string;
    qty: number;
    expectedPriceMinor: number;
  }>;
  cashReceivedMinor: number;
}): Promise<ActionResult<ReceiptDTO>> {
  try {
    const session = await requireActionPermission("pos:sell");
    const receipt = await checkoutSale(db, session.user, input);
    revalidatePath("/pos");
    revalidatePath("/products");
    revalidatePath("/transactions");
    revalidatePath("/dashboard");
    return { ok: true, data: receipt };
  } catch (err) {
    return toActionError(err);
  }
}

export async function getSaleReceiptAction(
  saleId: string,
): Promise<ActionResult<ReceiptDTO>> {
  try {
    const session = await requireActionPermission("transactions:view_own");
    const receipt = await getSaleReceipt(db, session.user, saleId);
    return { ok: true, data: receipt };
  } catch (err) {
    return toActionError(err);
  }
}

export async function getVoidReturnValueRequirementsAction(
  saleId: string,
): Promise<ActionResult<VoidReturnValueRequirement[]>> {
  try {
    const session = await requireActionPermission("transactions:void");
    const data = await getVoidReturnValueRequirements(db, session.user, saleId);
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

export async function voidSaleAction(input: VoidSaleInput): Promise<ActionResult<ReceiptDTO>> {
  try {
    const session = await requireActionPermission("transactions:void");
    const receipt = await voidSale(db, session.user, input);
    revalidatePath("/transactions");
    revalidatePath("/dashboard");
    revalidatePath("/products");
    revalidatePath("/pos");
    return { ok: true, data: receipt };
  } catch (err) {
    return toActionError(err);
  }
}
