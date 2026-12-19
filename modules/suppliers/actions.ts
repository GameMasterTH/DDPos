"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
import type {
  CreateStockReceiptDraftInput,
  CreateSupplierInput,
  SetSupplierActiveInput,
} from "./schema";
import {
  cancelStockReceipt,
  createStockReceiptDraft,
  createSupplier,
  postStockReceipt,
  setSupplierActive,
  type StockReceiptDTO,
  type SupplierDTO,
} from "./service";

function revalidateReceivingPaths() {
  revalidatePath("/receiving");
  revalidatePath("/products");
  revalidatePath("/pos");
  revalidatePath("/dashboard");
}

export async function createSupplierAction(
  input: CreateSupplierInput,
): Promise<ActionResult<SupplierDTO>> {
  try {
    const session = await requireActionPermission("receiving:manage");
    const created = await createSupplier(db, session.user, input);
    revalidateReceivingPaths();
    return { ok: true, data: created };
  } catch (err) {
    return toActionError(err);
  }
}

export async function setSupplierActiveAction(
  input: SetSupplierActiveInput,
): Promise<ActionResult<SupplierDTO>> {
  try {
    const session = await requireActionPermission("receiving:manage");
    const updated = await setSupplierActive(db, session.user, input);
    revalidateReceivingPaths();
    return { ok: true, data: updated };
  } catch (err) {
    return toActionError(err);
  }
}

export async function createStockReceiptDraftAction(
  input: CreateStockReceiptDraftInput,
): Promise<ActionResult<StockReceiptDTO>> {
  try {
    const session = await requireActionPermission("receiving:manage");
    const created = await createStockReceiptDraft(db, session.user, input);
    revalidateReceivingPaths();
    return { ok: true, data: created };
  } catch (err) {
    return toActionError(err);
  }
}

export async function postStockReceiptAction(
  receiptId: string,
): Promise<ActionResult<StockReceiptDTO>> {
  try {
    const session = await requireActionPermission("receiving:manage");
    const posted = await postStockReceipt(db, session.user, receiptId);
    revalidateReceivingPaths();
    return { ok: true, data: posted };
  } catch (err) {
    return toActionError(err);
  }
}

export async function cancelStockReceiptAction(
  receiptId: string,
): Promise<ActionResult<StockReceiptDTO>> {
  try {
    const session = await requireActionPermission("receiving:manage");
    const cancelled = await cancelStockReceipt(db, session.user, receiptId);
    revalidateReceivingPaths();
    return { ok: true, data: cancelled };
  } catch (err) {
    return toActionError(err);
  }
}
