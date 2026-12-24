"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
import {
  createConversionRule,
  executeStockConversion,
  setConversionRuleActive,
  type ConversionRuleDTO,
  type StockConversionDTO,
} from "./conversion";
import {
  adjustStock,
  listInventoryMovements,
  type AdjustStockResult,
  type InventoryMovementDTO,
} from "./service";

export async function adjustStockAction(input: {
  productId: string;
  delta: number;
  valueMinor?: number;
  reason: string;
}): Promise<ActionResult<AdjustStockResult>> {
  try {
    const session = await requireActionPermission("inventory:adjust");
    const result = await adjustStock(db, session.user, input);
    revalidatePath("/products");
    revalidatePath("/pos");
    return { ok: true, data: result };
  } catch (err) {
    return toActionError(err);
  }
}

export async function getInventoryMovementsAction(
  productId: string,
): Promise<ActionResult<InventoryMovementDTO[]>> {
  try {
    const session = await requireActionPermission("products:read");
    const movements = await listInventoryMovements(db, session.user, {
      productId,
      limit: 25,
    });
    return { ok: true, data: movements };
  } catch (err) {
    return toActionError(err);
  }
}

function revalidateInventoryPaths(): void {
  revalidatePath("/products");
  revalidatePath("/pos");
  revalidatePath("/dashboard");
  revalidatePath("/receiving");
}

export async function createConversionRuleAction(input: {
  sourceProductId: string;
  targetProductId: string;
  outputQtyPerSource: number;
}): Promise<ActionResult<ConversionRuleDTO>> {
  try {
    const session = await requireActionPermission("inventory:adjust");
    const created = await createConversionRule(db, session.user, input);
    revalidateInventoryPaths();
    return { ok: true, data: created };
  } catch (err) {
    return toActionError(err);
  }
}

export async function setConversionRuleActiveAction(input: {
  id: string;
  active: boolean;
}): Promise<ActionResult<ConversionRuleDTO>> {
  try {
    const session = await requireActionPermission("inventory:adjust");
    const updated = await setConversionRuleActive(db, session.user, input);
    revalidateInventoryPaths();
    return { ok: true, data: updated };
  } catch (err) {
    return toActionError(err);
  }
}

export async function executeStockConversionAction(input: {
  requestId: string;
  ruleId: string;
  sourceQty: number;
  reason: string;
}): Promise<ActionResult<StockConversionDTO>> {
  try {
    const session = await requireActionPermission("inventory:adjust");
    const conversion = await executeStockConversion(db, session.user, input);
    revalidateInventoryPaths();
    return { ok: true, data: conversion };
  } catch (err) {
    return toActionError(err);
  }
}
