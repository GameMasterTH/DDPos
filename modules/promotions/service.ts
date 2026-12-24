import type { PrismaClient } from "@/generated/prisma/client";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import { lockProducts } from "@/modules/inventory/locks";
import type { PromotionRuleInput } from "./engine";
import {
  createPromotionSchema,
  setBundleComponentsSchema,
  setPromotionActiveSchema,
  type CreatePromotionInput,
  type SetBundleComponentsInput,
  type SetPromotionActiveInput,
} from "./schema";

export interface PromotionDTO extends PromotionRuleInput {
  startsAt: string | null;
  endsAt: string | null;
  productSku: string | null;
  productName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BundleComponentDTO {
  id: string;
  componentProductId: string;
  sku: string;
  name: string;
  unitName: string;
  stockQty: number;
  qty: number;
}

export interface BundleProductDTO {
  id: string;
  sku: string;
  name: string;
  category: string;
  priceMinor: number;
  active: boolean;
  components: BundleComponentDTO[];
}

function parseOrThrow<T>(
  parsed:
    | { success: true; data: T }
    | {
        success: false;
        error: {
          flatten: () => { fieldErrors: Record<string, string[] | undefined> };
        };
      },
  message: string,
): T {
  if (!parsed.success) {
    const raw = parsed.error.flatten().fieldErrors;
    const fieldErrors: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (v && v.length > 0) fieldErrors[k] = v;
    }
    throw new AppError("VALIDATION_ERROR", message, fieldErrors);
  }
  return parsed.data;
}

function toPromotionDTO(row: {
  id: string;
  name: string;
  type: "BUY_X_GET_Y" | "PERCENT_DISCOUNT";
  productId: string | null;
  buyQty: number | null;
  freeQty: number | null;
  discountBps: number | null;
  maxApplications: number | null;
  version: number;
  active: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  product: { sku: string; name: string } | null;
}): PromotionDTO {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    productId: row.productId,
    buyQty: row.buyQty,
    freeQty: row.freeQty,
    discountBps: row.discountBps,
    maxApplications: row.maxApplications,
    version: row.version,
    active: row.active,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    endsAt: row.endsAt ? row.endsAt.toISOString() : null,
    productSku: row.product?.sku ?? null,
    productName: row.product?.name ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toBundleProductDTO(row: {
  id: string;
  sku: string;
  name: string;
  categoryMaster: { name: string };
  priceMinor: number;
  active: boolean;
  bundleComponents: Array<{
    id: string;
    componentProductId: string;
    qty: number;
    componentProduct: {
      sku: string;
      name: string;
      unitName: string;
      stockQty: number;
    };
  }>;
}): BundleProductDTO {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    category: row.categoryMaster.name,
    priceMinor: row.priceMinor,
    active: row.active,
    components: row.bundleComponents.map((c) => ({
      id: c.id,
      componentProductId: c.componentProductId,
      sku: c.componentProduct.sku,
      name: c.componentProduct.name,
      unitName: c.componentProduct.unitName,
      stockQty: c.componentProduct.stockQty,
      qty: c.qty,
    })),
  };
}

export async function listPromotions(
  prisma: PrismaClient,
  actor: AuthUser,
): Promise<PromotionDTO[]> {
  assertPermission(actor, "promotions:manage");

  const rows = await prisma.promotion.findMany({
    include: {
      product: {
        select: { sku: true, name: true },
      },
    },
    orderBy: [{ active: "desc" }, { createdAt: "desc" }],
  });

  return rows.map(toPromotionDTO);
}

export async function listActivePromotionsForPos(
  prisma: PrismaClient,
  actor: AuthUser,
  now: Date = new Date(),
): Promise<PromotionRuleInput[]> {
  assertPermission(actor, "products:read");

  const rows = await prisma.promotion.findMany({
    where: {
      active: true,
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
      ],
    },
    orderBy: { id: "asc" },
  });

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    type: row.type,
    productId: row.productId,
    buyQty: row.buyQty,
    freeQty: row.freeQty,
    discountBps: row.discountBps,
    maxApplications: row.maxApplications,
    version: row.version,
    active: row.active,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    endsAt: row.endsAt ? row.endsAt.toISOString() : null,
  }));
}

export async function createPromotion(
  prisma: PrismaClient,
  actor: AuthUser,
  rawInput: CreatePromotionInput,
): Promise<PromotionDTO> {
  assertPermission(actor, "promotions:manage");

  const input = parseOrThrow(
    createPromotionSchema.safeParse(rawInput),
    "Invalid promotion details.",
  );

  const productId = input.productId ?? null;
  if (productId !== null) {
    const product = await prisma.product.findUnique({
      where: { id: productId },
      select: { id: true },
    });
    if (!product) {
      throw new AppError("NOT_FOUND", "Target product not found.");
    }
  }

  const startsAt =
    input.startsAt && input.startsAt !== "" ? new Date(input.startsAt) : null;
  const endsAt =
    input.endsAt && input.endsAt !== "" ? new Date(input.endsAt) : null;

  const created = await prisma.$transaction(async (tx) => {
    const promo = await tx.promotion.create({
      data: {
        name: input.name,
        type: input.type,
        productId,
        buyQty: input.type === "BUY_X_GET_Y" ? (input.buyQty ?? null) : null,
        freeQty: input.type === "BUY_X_GET_Y" ? (input.freeQty ?? null) : null,
        discountBps:
          input.type === "PERCENT_DISCOUNT" ? (input.discountBps ?? null) : null,
        maxApplications:
          input.type === "BUY_X_GET_Y" ? (input.maxApplications ?? null) : null,
        startsAt,
        endsAt,
        version: 1,
        active: true,
      },
      include: {
        product: {
          select: { sku: true, name: true },
        },
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "PROMOTION_CREATED",
        entityType: "Promotion",
        entityId: promo.id,
        metadata: {
          name: promo.name,
          type: promo.type,
          productId: promo.productId,
          buyQty: promo.buyQty,
          freeQty: promo.freeQty,
          discountBps: promo.discountBps,
          maxApplications: promo.maxApplications,
          startsAt: promo.startsAt ? promo.startsAt.toISOString() : null,
          endsAt: promo.endsAt ? promo.endsAt.toISOString() : null,
        },
      },
    });

    return promo;
  });

  return toPromotionDTO(created);
}

export async function setPromotionActive(
  prisma: PrismaClient,
  actor: AuthUser,
  rawInput: SetPromotionActiveInput,
): Promise<PromotionDTO> {
  assertPermission(actor, "promotions:manage");

  const input = parseOrThrow(
    setPromotionActiveSchema.safeParse(rawInput),
    "Invalid promotion status update.",
  );

  const existing = await prisma.promotion.findUnique({
    where: { id: input.id },
    select: { id: true, active: true },
  });
  if (!existing) {
    throw new AppError("NOT_FOUND", "Promotion not found.");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const promo = await tx.promotion.update({
      where: { id: input.id },
      data: { active: input.active },
      include: {
        product: {
          select: { sku: true, name: true },
        },
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "PROMOTION_UPDATED",
        entityType: "Promotion",
        entityId: promo.id,
        metadata: {
          previousActive: existing.active,
          active: promo.active,
        },
      },
    });

    return promo;
  });

  return toPromotionDTO(updated);
}

export async function setBundleComponents(
  prisma: PrismaClient,
  actor: AuthUser,
  rawInput: SetBundleComponentsInput,
): Promise<BundleProductDTO> {
  assertPermission(actor, "promotions:manage");

  const input = parseOrThrow(
    setBundleComponentsSchema.safeParse(rawInput),
    "Invalid bundle components.",
  );

  // Merge duplicate componentProductId entries by summing qty
  const merged = new Map<string, number>();
  for (const item of input.components) {
    if (item.componentProductId === input.bundleProductId) {
      throw new AppError(
        "VALIDATION_ERROR",
        "A bundle cannot include itself as a component.",
        { components: ["A bundle cannot include itself as a component."] },
      );
    }
    const current = merged.get(item.componentProductId) ?? 0;
    const nextQty = current + item.qty;
    if (nextQty > 1000) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Combined component quantity exceeds 1000.",
        { components: ["Combined component quantity exceeds 1000."] },
      );
    }
    merged.set(item.componentProductId, nextQty);
  }

  const componentIds = Array.from(merged.keys());

  const updated = await prisma.$transaction(async (tx) => {
    const lockedRows = await lockProducts(tx, [input.bundleProductId, ...componentIds]);

    const bundleProduct = lockedRows.find((p) => p.id === input.bundleProductId);
    if (!bundleProduct) {
      throw new AppError("NOT_FOUND", "Bundle product not found.");
    }

    const usedAsComponent = await tx.bundleComponent.findFirst({
      where: { componentProductId: input.bundleProductId },
      select: { bundleProductId: true },
    });
    if (usedAsComponent) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Cannot convert a product into a bundle while it is already used as a component of another bundle.",
      );
    }

    const componentProducts = lockedRows.filter((p) =>
      componentIds.includes(p.id),
    );

    if (componentProducts.length !== componentIds.length) {
      throw new AppError(
        "NOT_FOUND",
        "One or more component products were not found.",
      );
    }

    const nestedBundle = componentProducts.find((p) => p.isBundle);
    if (nestedBundle) {
      throw new AppError(
        "VALIDATION_ERROR",
        `Nested bundles are not supported: "${nestedBundle.name}" is already a bundle.`,
        { components: ["Bundle components cannot themselves be bundles."] },
      );
    }

    if (!bundleProduct.isBundle && bundleProduct.stockQty > 0) {
      throw new AppError(
        "CONFLICT",
        `Cannot convert "${bundleProduct.name}" to a virtual bundle while it has physical stock (${bundleProduct.stockQty}). Adjust stock to 0 first.`,
      );
    }

    // A void restores physical debits even if a bundle's components later change.
    if (!bundleProduct.isBundle) {
      const outstandingSale = await tx.inventoryMovement.findFirst({
        where: {
          productId: bundleProduct.id,
          delta: { lt: 0 },
          sale: { status: "COMPLETED" },
        },
        select: { id: true },
      });
      if (outstandingSale) {
        throw new AppError(
          "CONFLICT",
          "A completed sale can still return stock to this SKU. Use a separate bundle SKU.",
        );
      }
    }

    await tx.product.update({
      where: { id: input.bundleProductId },
      data: { isBundle: true, orderRevision: { increment: 1 } },
    });

    await tx.bundleComponent.deleteMany({
      where: { bundleProductId: input.bundleProductId },
    });

    await tx.bundleComponent.createMany({
      data: Array.from(merged.entries()).map(([componentProductId, qty]) => ({
        bundleProductId: input.bundleProductId,
        componentProductId,
        qty,
      })),
    });

    const reloaded = await tx.product.findUniqueOrThrow({
      where: { id: input.bundleProductId },
      include: {
        categoryMaster: { select: { name: true } },
        bundleComponents: {
          include: {
            componentProduct: {
              select: {
                sku: true,
                name: true,
                unitName: true,
                stockQty: true,
              },
            },
          },
          orderBy: { componentProduct: { name: "asc" } },
        },
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "BUNDLE_UPDATED",
        entityType: "Product",
        entityId: input.bundleProductId,
        metadata: {
          components: Array.from(merged.entries()).map(
            ([componentProductId, qty]) => ({ componentProductId, qty }),
          ),
        },
      },
    });

    return reloaded;
  });

  return toBundleProductDTO(updated);
}

export async function listBundleProducts(
  prisma: PrismaClient,
  actor: AuthUser,
): Promise<BundleProductDTO[]> {
  assertPermission(actor, "promotions:manage");

  const rows = await prisma.product.findMany({
    where: { isBundle: true },
    include: {
      categoryMaster: { select: { name: true } },
      bundleComponents: {
        include: {
          componentProduct: {
            select: {
              sku: true,
              name: true,
              unitName: true,
              stockQty: true,
            },
          },
        },
        orderBy: { componentProduct: { name: "asc" } },
      },
    },
    orderBy: [{ active: "desc" }, { name: "asc" }],
  });

  return rows.map(toBundleProductDTO);
}
