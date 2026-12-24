import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { activationId, lockCatalog } from "@/modules/costing/valuation";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import { readReservedQuantities } from "@/modules/inventory/stock-read";
import {
  createProductSchema,
  listProductsQuerySchema,
  lookupProductBySkuSchema,
  setProductActiveSchema,
  updateProductSchema,
  type CreateProductInput,
  type ListProductsQuery,
  type LookupProductBySkuInput,
  type SetProductActiveInput,
  type UpdateProductInput,
} from "./schema";

export interface ProductDTO {
  id: string;
  sku: string;
  name: string;
  categoryId: string;
  category: string;
  priceMinor: number;
  stockQty: number;
  onHandQty?: number;
  reservedQty?: number;
  availableQty?: number;
  unitName: string;
  variantGroup: string | null;
  lowStockThreshold: number;
  imageUrl?: string | null;
  isBundle?: boolean;
  stockParts?: Array<{ productId: string; qty: number; available: number }>;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductListResult {
  items: ProductDTO[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  stats: {
    totalProducts: number;
    activeProducts: number;
    totalStock: number;
    categoriesCount: number;
  };
}

const PRODUCT_SELECT = {
  id: true,
  sku: true,
  name: true,
  categoryId: true,
  categoryMaster: { select: { name: true } },
  priceMinor: true,
  stockQty: true,
  unitName: true,
  variantGroup: true,
  lowStockThreshold: true,
  imageUrl: true,
  isBundle: true,
  active: true,
  createdAt: true,
  updatedAt: true,
} as const;

const PRODUCT_STOCK_SELECT = {
  ...PRODUCT_SELECT,
  bundleComponents: {
    select: {
      qty: true,
      componentProduct: {
        select: { id: true, stockQty: true, active: true, isBundle: true },
      },
    },
  },
} as const;

type ProductWithComponents = Prisma.ProductGetPayload<{ select: typeof PRODUCT_STOCK_SELECT }>;

function physicalStock(product: { id: string; stockQty: number }, holds: Map<string, number>) {
  const reservedQty = holds.get(product.id) ?? 0;
  return {
    onHandQty: product.stockQty,
    reservedQty,
    availableQty: product.stockQty - reservedQty,
  };
}

function stockDTO({ bundleComponents, ...product }: ProductWithComponents, holds: Map<string, number>) {
  const dto = toProductDTO(product);
  if (!product.isBundle) return { ...dto, ...physicalStock(product, holds) };
  const stockParts = bundleComponents.map(({ qty, componentProduct: part }) => ({
    productId: part.id,
    qty,
    available: part.active && !part.isBundle ? physicalStock(part, holds).availableQty : 0,
  }));
  const availableQty = stockParts.length
    ? Math.min(...stockParts.map(part => part.qty > 0 ? Math.floor(part.available / part.qty) : 0))
    : 0;
  return { ...dto, onHandQty: 0, reservedQty: 0, availableQty: Math.max(0, availableQty), stockParts };
}

async function stockRows(tx: Prisma.TransactionClient, products: ProductWithComponents[]) {
  const ids = new Set<string>();
  for (const product of products) {
    if (!product.isBundle) ids.add(product.id);
    for (const component of product.bundleComponents) ids.add(component.componentProduct.id);
  }
  const holds = await readReservedQuantities(tx, [...ids]);
  return products.map(product => stockDTO(product, holds));
}

function toProductDTO({ categoryMaster, ...product }: Prisma.ProductGetPayload<{ select: typeof PRODUCT_SELECT }>): ProductDTO {
  return { ...product, category: categoryMaster.name };
}

async function requireActiveCategory(tx: Prisma.TransactionClient, categoryId: string) {
  // Hold the row through commit to prevent deactivation during assignment.
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Category" WHERE id = ${categoryId} AND active FOR SHARE
  `;
  if (!rows.length) {
    throw new AppError("VALIDATION_ERROR", "กรุณาเลือกหมวดหมู่ที่ใช้งานอยู่", {
      categoryId: ["กรุณาเลือกหมวดหมู่ที่ใช้งานอยู่"],
    });
  }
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
): T {
  if (!parsed.success) {
    const raw = parsed.error.flatten().fieldErrors;
    const fieldErrors: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (v && v.length > 0) {
        fieldErrors[k] = v;
      }
    }
    throw new AppError(
      "VALIDATION_ERROR",
      "Please check the product fields.",
      fieldErrors,
    );
  }
  return parsed.data;
}

export async function listProducts(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawQuery?: ListProductsQuery,
): Promise<ProductListResult> {
  assertPermission(actor, "products:read");

  const query = parseOrThrow(
    listProductsQuerySchema.safeParse(rawQuery ?? {}),
  );

  const where: Prisma.ProductWhereInput = {};
  if (query.activeFilter === "active") {
    where.active = true;
  } else if (query.activeFilter === "inactive") {
    where.active = false;
  }

  if (query.search) {
    where.OR = [
      { name: { contains: query.search, mode: "insensitive" } },
      { sku: { contains: query.search, mode: "insensitive" } },
      { categoryMaster: { name: { contains: query.search, mode: "insensitive" } } },
    ];
  }

  const [totalCount, allProductAgg, activeProductsCount, categories] =
    await Promise.all([
      prisma.product.count({ where }),
      prisma.product.aggregate({
        _count: { id: true },
        _sum: { stockQty: true },
      }),
      prisma.product.count({ where: { active: true } }),
      prisma.product.findMany({
        select: { categoryId: true },
        distinct: ["categoryId"],
      }),
    ]);

  const totalPages = Math.max(1, Math.ceil(totalCount / query.pageSize));

  const page = Math.min(query.page, totalPages);
  const items = await prisma.$transaction(async tx => {
    const products = await tx.product.findMany({
      where,
      select: PRODUCT_STOCK_SELECT,
      orderBy: [{ active: "desc" }, { name: "asc" }, { id: "asc" }],
      skip: (page - 1) * query.pageSize,
      take: query.pageSize,
    });
    return stockRows(tx, products);
  }, { isolationLevel: "RepeatableRead" });

  return {
    items,
    page,
    pageSize: query.pageSize,
    totalCount,
    totalPages,
    stats: {
      totalProducts: allProductAgg._count.id,
      activeProducts: activeProductsCount,
      totalStock: allProductAgg._sum.stockQty ?? 0,
      categoriesCount: categories.length,
    },
  };
}

export async function listActiveProductsForPos(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
): Promise<ProductDTO[]> {
  assertPermission(actor, "products:read");

  return prisma.$transaction(async tx => {
    const products = await tx.product.findMany({
      where: { active: true },
      select: PRODUCT_STOCK_SELECT,
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return (await stockRows(tx, products)).map(product => ({ ...product, stockQty: product.availableQty }));
  }, { isolationLevel: "RepeatableRead" });
}

export async function lookupActiveProductBySku(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: LookupProductBySkuInput,
): Promise<ProductDTO> {
  assertPermission(actor, "products:read");

  const input = parseOrThrow(lookupProductBySkuSchema.safeParse(rawInput));

  return prisma.$transaction(async tx => {
    const product = await tx.product.findFirst({
      where: { sku: { equals: input.sku, mode: "insensitive" } },
      select: PRODUCT_STOCK_SELECT,
    });
    if (!product) throw new AppError("NOT_FOUND", "No product found with that SKU.");
    if (!product.active) throw new AppError("CONFLICT", "This product is inactive and cannot be sold.");

    const [stock] = await stockRows(tx, [product]);
    if (stock.availableQty <= 0) {
      throw new AppError("OUT_OF_STOCK", "This product is currently out of stock.");
    }
    return { ...stock, stockQty: stock.availableQty };
  }, { isolationLevel: "RepeatableRead" });
}

export async function createProduct(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: CreateProductInput,
): Promise<ProductDTO> {
  assertPermission(actor, "products:manage");

  const input = parseOrThrow(createProductSchema.safeParse(rawInput));

  try {
    return await prisma.$transaction(async (tx) => {
      await requireActiveCategory(tx, input.categoryId);
      await lockCatalog(tx);
      const active = await tx.valuationActivation.findUnique({ where: { id: activationId } });
      if (active && input.openingStock && input.openingValueMinor == null) {
        throw new AppError("VALIDATION_ERROR", "ระบุมูลค่าจริงของสต็อกเริ่มต้น");
      }
      const valueDeltaMinor = active ? BigInt(input.openingValueMinor ?? 0) : null;
      const created = await tx.product.create({
        data: {
          sku: input.sku,
          name: input.name,
          categoryId: input.categoryId,
          priceMinor: input.priceMinor,
          stockQty: input.openingStock,
          unitName: input.unitName,
          variantGroup: input.variantGroup ?? null,
          lowStockThreshold: input.lowStockThreshold,
          imageUrl: input.imageUrl ?? null,
          active: true,
        },
        select: PRODUCT_SELECT,
      });

      if (active) {
        await tx.productValuation.create({ data: {
          productId: created.id, activationId, openingQty: 0, openingValueMinor: BigInt(0),
          totalValueMinor: input.openingStock ? valueDeltaMinor! : BigInt(0),
        } });
      }
      if (input.openingStock > 0) {
        await tx.inventoryMovement.create({
          data: {
            productId: created.id,
            createdAt: new Date(),
            delta: input.openingStock,
            valueDeltaMinor,
            reason: "OPENING_STOCK",
            actorId: actor.id,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: "PRODUCT_CREATED",
          entityType: "Product",
          entityId: created.id,
          metadata: {
            sku: created.sku,
            name: created.name,
            priceMinor: created.priceMinor,
            openingStock: input.openingStock,
            unitName: created.unitName,
            variantGroup: created.variantGroup,
            lowStockThreshold: created.lowStockThreshold,
          },
        },
      });

      return toProductDTO(created);
    });
  } catch (err) {
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      throw new AppError("CONFLICT", "A product with this SKU already exists.", {
        sku: ["SKU already exists."],
      });
    }
    throw err;
  }
}

export async function updateProduct(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: UpdateProductInput,
): Promise<ProductDTO> {
  assertPermission(actor, "products:manage");

  const input = parseOrThrow(updateProductSchema.safeParse(rawInput));

  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.product.findUnique({
        where: { id: input.id },
        select: PRODUCT_SELECT,
      });

      if (!existing) {
        throw new AppError("NOT_FOUND", "Product not found.");
      }

      if (existing.categoryId !== input.categoryId) {
        await requireActiveCategory(tx, input.categoryId);
      }

      // Stock is intentionally NOT editable via updateProduct; use adjustStock instead.
      const updated = await tx.product.update({
        where: { id: input.id },
        data: {
          sku: input.sku,
          name: input.name,
          categoryId: existing.categoryId === input.categoryId ? undefined : input.categoryId,
          priceMinor: input.priceMinor,
          unitName: input.unitName,
          variantGroup:
            input.variantGroup === undefined
              ? existing.variantGroup
              : input.variantGroup,
          lowStockThreshold: input.lowStockThreshold,
          imageUrl:
            input.imageUrl === undefined ? existing.imageUrl : input.imageUrl,
        },
        select: PRODUCT_SELECT,
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: "PRODUCT_UPDATED",
          entityType: "Product",
          entityId: updated.id,
          metadata: {
            sku: updated.sku,
            name: updated.name,
            categoryId: updated.categoryId,
            category: updated.categoryMaster.name,
            previousPriceMinor: existing.priceMinor,
            priceMinor: updated.priceMinor,
            unitName: updated.unitName,
            variantGroup: updated.variantGroup,
            lowStockThreshold: updated.lowStockThreshold,
          },
        },
      });

      return toProductDTO(updated);
    });
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      throw new AppError("CONFLICT", "A product with this SKU already exists.", {
        sku: ["SKU already exists."],
      });
    }
    throw err;
  }
}

export async function setProductActive(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: SetProductActiveInput,
): Promise<ProductDTO> {
  assertPermission(actor, "products:manage");

  const input = parseOrThrow(setProductActiveSchema.safeParse(rawInput));

  return prisma.$transaction(async (tx) => {
    const existing = await tx.product.findUnique({
      where: { id: input.id },
      select: { id: true, sku: true, name: true },
    });

    if (!existing) {
      throw new AppError("NOT_FOUND", "Product not found.");
    }

    const updated = await tx.product.update({
      where: { id: input.id },
      data: { active: input.active },
      select: PRODUCT_SELECT,
    });

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: input.active ? "PRODUCT_ACTIVATED" : "PRODUCT_DEACTIVATED",
        entityType: "Product",
        entityId: updated.id,
        metadata: {
          sku: updated.sku,
          active: updated.active,
        },
      },
    });

    return toProductDTO(updated);
  });
}
