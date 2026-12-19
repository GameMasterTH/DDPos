"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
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
