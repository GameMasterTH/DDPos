"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import type { Permission } from "@/lib/server/authorization";
import { assertOrdersWriteEnabled, reservationsEnabled } from "@/lib/server/bakery";
import { db } from "@/lib/server/db";
import { AppError, type ActionResult, toActionError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import { searchOrderProducts } from "./queries";
import {
  allocateOrder,
  approveLateOrder,
  cancelOrder,
  confirmOrder,
  createOrder,
  fulfillOrder,
  previewOrder,
  readyOrder,
} from "./service";

export type OrderDraftInput = {
  requestId: string;
  pickupAt: string;
  items: { productId: string; qty: number }[];
};

export type OrderRevisionInput = { requestId: string; orderId: string; revision: number };

async function runOrderAction<T>(
  permission: Permission,
  operation: (actor: AuthUser) => Promise<T>,
  options: { changed?: boolean; reservations?: boolean; stock?: boolean } = {},
): Promise<ActionResult<T>> {
  try {
    const { user } = await requireActionPermission(permission);
    assertOrdersWriteEnabled();
    if (options.reservations && !reservationsEnabled()) {
      throw new AppError("FORBIDDEN", "ระบบจัดจองและส่งมอบยังปิดใช้งาน");
    }
    const result = await operation(user);
    if (options.changed) revalidatePath("/orders");
    if (options.stock) {
      for (const path of ["/pos", "/products", "/receiving", "/dashboard", "/reports", "/shifts", "/transactions"]) {
        revalidatePath(path);
      }
    }
    return { ok: true, data: result };
  } catch (error) {
    return toActionError(error);
  }
}

export async function createOrderAction(input: OrderDraftInput) {
  return runOrderAction("orders:manage", (actor) => createOrder(db, actor, input), { changed: true });
}

export async function cancelOrderAction(input: OrderRevisionInput) {
  return runOrderAction("orders:cancel", (actor) => cancelOrder(db, actor, input), { changed: true, stock: true });
}

export async function searchOrderProductsAction(term: string) {
  return runOrderAction("orders:manage", (actor) => searchOrderProducts(db, actor, term));
}

export async function previewOrderAction(orderId: string) {
  return runOrderAction("orders:manage", (actor) => previewOrder(db, actor, orderId), { reservations: true });
}

export async function confirmOrderAction(input: OrderRevisionInput & { expectedQuote: string }) {
  return runOrderAction("orders:manage", (actor) => {
    if (typeof input?.expectedQuote !== "string" || !/^[0-9a-f]{64}$/.test(input.expectedQuote)) {
      throw new AppError("VALIDATION_ERROR", "ตรวจใบเสนอราคาก่อนยืนยัน");
    }
    return confirmOrder(db, actor, input);
  }, { reservations: true, changed: true, stock: true });
}

export async function allocateOrderAction(input: OrderRevisionInput) {
  return runOrderAction("orders:manage", (actor) => allocateOrder(db, actor, input), {
    reservations: true, changed: true, stock: true,
  });
}

export async function readyOrderAction(input: OrderRevisionInput) {
  return runOrderAction("orders:manage", (actor) => readyOrder(db, actor, input), { reservations: true, changed: true });
}

export async function approveLateOrderAction(input: OrderRevisionInput) {
  return runOrderAction("orders:cancel", (actor) => approveLateOrder(db, actor, input), { reservations: true, changed: true });
}

export async function fulfillOrderAction(input: OrderRevisionInput & { cashReceivedMinor: number }) {
  return runOrderAction("orders:manage", (actor) => fulfillOrder(db, actor, input), {
    reservations: true, changed: true, stock: true,
  });
}
