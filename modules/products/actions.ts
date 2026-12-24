"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
import {
  createProduct,
  listActiveProductsForPos,
  lookupActiveProductBySku,
  setProductActive,
  updateProduct,
  type ProductDTO,
} from "./service";

export async function createProductAction(input: {
  sku: string;
  name: string;
  categoryId: string;
  priceMinor: number;
  openingStock: number;
  openingValueMinor?: number;
  unitName?: string;
  variantGroup?: string | null;
  lowStockThreshold?: number;
  imageUrl?: string | null;
}): Promise<ActionResult<ProductDTO>> {
  try {
    const session = await requireActionPermission("products:manage");
    const created = await createProduct(db, session.user, input);
    revalidatePath("/products");
    revalidatePath("/pos");
    revalidatePath("/dashboard");
    return { ok: true, data: created };
  } catch (err) {
    return toActionError(err);
  }
}

export async function updateProductAction(input: {
  id: string;
  sku: string;
  name: string;
  categoryId: string;
  priceMinor: number;
  unitName?: string;
  variantGroup?: string | null;
  lowStockThreshold?: number;
  imageUrl?: string | null;
}): Promise<ActionResult<ProductDTO>> {
  try {
    const session = await requireActionPermission("products:manage");
    const updated = await updateProduct(db, session.user, input);
    revalidatePath("/products");
    revalidatePath("/pos");
    revalidatePath("/dashboard");
    return { ok: true, data: updated };
  } catch (err) {
    return toActionError(err);
  }
}

export async function setProductActiveAction(input: {
  id: string;
  active: boolean;
}): Promise<ActionResult<ProductDTO>> {
  try {
    const session = await requireActionPermission("products:manage");
    const updated = await setProductActive(db, session.user, input);
    revalidatePath("/products");
    revalidatePath("/pos");
    revalidatePath("/dashboard");
    return { ok: true, data: updated };
  } catch (err) {
    return toActionError(err);
  }
}

export async function lookupPosProductBySkuAction(
  sku: string,
): Promise<ActionResult<ProductDTO>> {
  try {
    const session = await requireActionPermission("products:read");
    const product = await lookupActiveProductBySku(db, session.user, { sku });
    return { ok: true, data: product };
  } catch (err) {
    return toActionError(err);
  }
}

export async function listActiveProductsForPosAction(): Promise<
  ActionResult<ProductDTO[]>
> {
  try {
    const session = await requireActionPermission("products:read");
    const products = await listActiveProductsForPos(db, session.user);
    return { ok: true, data: products };
  } catch (err) {
    return toActionError(err);
  }
}
