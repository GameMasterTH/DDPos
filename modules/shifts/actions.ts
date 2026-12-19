"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
import type {
  CloseShiftInput,
  OpenShiftInput,
  ReconciliationNoteInput,
  RecordCashMovementInput,
} from "./schema";
import {
  closeShift,
  openShift,
  recordCashMovement,
  recordShiftReconciliationNote,
  type CashMovementDTO,
  type ShiftSummaryDTO,
} from "./service";

export async function openShiftAction(
  input: OpenShiftInput,
): Promise<ActionResult<ShiftSummaryDTO>> {
  try {
    const session = await requireActionPermission("shifts:manage_own");
    const shift = await openShift(db, session.user, input);
    revalidatePath("/shifts");
    revalidatePath("/pos");
    return { ok: true, data: shift };
  } catch (err) {
    return toActionError(err);
  }
}

export async function recordCashMovementAction(
  input: RecordCashMovementInput,
): Promise<ActionResult<CashMovementDTO>> {
  try {
    const session = await requireActionPermission("shifts:manage_own");
    const movement = await recordCashMovement(db, session.user, input);
    revalidatePath("/shifts");
    revalidatePath("/pos");
    return { ok: true, data: movement };
  } catch (err) {
    return toActionError(err);
  }
}

export async function closeShiftAction(
  input: CloseShiftInput,
): Promise<ActionResult<ShiftSummaryDTO>> {
  try {
    const session = await requireActionPermission("shifts:manage_own");
    const shift = await closeShift(db, session.user, input);
    revalidatePath("/shifts");
    revalidatePath("/pos");
    revalidatePath("/transactions");
    return { ok: true, data: shift };
  } catch (err) {
    return toActionError(err);
  }
}

export async function recordShiftReconciliationNoteAction(
  input: ReconciliationNoteInput,
): Promise<ActionResult<{ id: string; note: string }>> {
  try {
    const session = await requireActionPermission("shifts:override");
    const result = await recordShiftReconciliationNote(db, session.user, input);
    revalidatePath("/shifts");
    revalidatePath("/pos");
    return { ok: true, data: result };
  } catch (err) {
    return toActionError(err);
  }
}
