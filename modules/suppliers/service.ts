import type { PrismaClient } from "@/generated/prisma/client";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import {
  createStockReceiptDraftSchema,
  createSupplierSchema,
  setSupplierActiveSchema,
  stockReceiptIdSchema,
  type CreateStockReceiptDraftInput,
  type CreateSupplierInput,
  type SetSupplierActiveInput,
} from "./schema";

export interface SupplierDTO {
  id: string;
  name: string;
  contactName: string;
  phone: string;
  note: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StockReceiptItemDTO {
  id: string;
  productId: string;
  skuSnapshot: string;
  nameSnapshot: string;
  qty: number;
  unitCostMinor: number | null;
}

export interface StockReceiptDTO {
  id: string;
  receiptNo: string;
  requestId: string;
  supplierId: string | null;
  supplierNameSnapshot: string;
  status: "DRAFT" | "RECEIVED" | "CANCELLED";
  note: string;
  createdById: string;
  postedById: string | null;
  postedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  items: StockReceiptItemDTO[];
}

export interface LowStockProductDTO {
  id: string;
  sku: string;
  name: string;
  category: string;
  stockQty: number;
  priceMinor: number;
  unitName: string;
  lowStockThreshold: number;
}

const SUPPLIER_SELECT = {
  id: true,
  name: true,
  contactName: true,
  phone: true,
  note: true,
  active: true,
  createdAt: true,
  updatedAt: true,
} as const;

const STOCK_RECEIPT_INCLUDE = {
  items: {
    select: {
      id: true,
      productId: true,
      skuSnapshot: true,
      nameSnapshot: true,
      qty: true,
      unitCostMinor: true,
    },
    orderBy: { productId: "asc" },
  },
} as const;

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
      if (v && v.length > 0) {
        fieldErrors[k] = v;
      }
    }
    throw new AppError("VALIDATION_ERROR", message, fieldErrors);
  }
  return parsed.data;
}

function isUniqueConstraintError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "P2002",
  );
}

function mapSupplier(row: {
  id: string;
  name: string;
  contactName: string;
  phone: string;
  note: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}): SupplierDTO {
  return {
    id: row.id,
    name: row.name,
    contactName: row.contactName,
    phone: row.phone,
    note: row.note,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapStockReceipt(row: {
  id: string;
  receiptNo: string;
  requestId: string;
  supplierId: string | null;
  supplierNameSnapshot: string;
  status: "DRAFT" | "RECEIVED" | "CANCELLED";
  note: string;
  createdById: string;
  postedById: string | null;
  postedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  items: StockReceiptItemDTO[];
}): StockReceiptDTO {
  return {
    id: row.id,
    receiptNo: row.receiptNo,
    requestId: row.requestId,
    supplierId: row.supplierId,
    supplierNameSnapshot: row.supplierNameSnapshot,
    status: row.status,
    note: row.note,
    createdById: row.createdById,
    postedById: row.postedById,
    postedAt: row.postedAt ? row.postedAt.toISOString() : null,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    items: row.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      skuSnapshot: item.skuSnapshot,
      nameSnapshot: item.nameSnapshot,
      qty: item.qty,
      unitCostMinor: item.unitCostMinor,
    })),
  };
}

export async function listSuppliers(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
): Promise<SupplierDTO[]> {
  assertPermission(actor, "receiving:manage");

  const rows = await prisma.supplier.findMany({
    select: SUPPLIER_SELECT,
    orderBy: [{ name: "asc" }],
  });

  return rows.map(mapSupplier);
}

export async function createSupplier(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: CreateSupplierInput,
): Promise<SupplierDTO> {
  assertPermission(actor, "receiving:manage");

  const input = parseOrThrow(
    createSupplierSchema.safeParse(rawInput),
    "Please check the supplier fields.",
  );

  try {
    const created = await prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.create({
        data: {
          name: input.name,
          contactName: input.contactName,
          phone: input.phone,
          note: input.note,
          active: true,
        },
        select: SUPPLIER_SELECT,
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: "SUPPLIER_CREATED",
          entityType: "Supplier",
          entityId: supplier.id,
          metadata: {
            name: supplier.name,
          },
        },
      });

      return supplier;
    });

    return mapSupplier(created);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new AppError(
        "CONFLICT",
        "A supplier with this name already exists.",
        { name: ["Supplier name already exists."] },
      );
    }
    throw err;
  }
}

export async function setSupplierActive(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: SetSupplierActiveInput,
): Promise<SupplierDTO> {
  assertPermission(actor, "receiving:manage");

  const input = parseOrThrow(
    setSupplierActiveSchema.safeParse(rawInput),
    "Please check the supplier status request.",
  );

  const updated = await prisma.$transaction(async (tx) => {
    const existing = await tx.supplier.findUnique({
      where: { id: input.id },
      select: { id: true, name: true },
    });

    if (!existing) {
      throw new AppError("NOT_FOUND", "Supplier not found.");
    }

    const supplier = await tx.supplier.update({
      where: { id: input.id },
      data: { active: input.active },
      select: SUPPLIER_SELECT,
    });

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "SUPPLIER_UPDATED",
        entityType: "Supplier",
        entityId: supplier.id,
        metadata: {
          name: supplier.name,
          active: supplier.active,
        },
      },
    });

    return supplier;
  });

  return mapSupplier(updated);
}

export async function createStockReceiptDraft(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: CreateStockReceiptDraftInput,
): Promise<StockReceiptDTO> {
  assertPermission(actor, "receiving:manage");

  const input = parseOrThrow(
    createStockReceiptDraftSchema.safeParse(rawInput),
    "Please check the stock receipt fields.",
  );

  try {
    const created = await prisma.$transaction(async (tx) => {
      const existingByRequest = await tx.stockReceipt.findUnique({
        where: { requestId: input.requestId },
        include: STOCK_RECEIPT_INCLUDE,
      });

      if (existingByRequest) {
        if (existingByRequest.receiptNo !== input.receiptNo) {
          throw new AppError(
            "CONFLICT",
            "Request ID was already used for a different receipt number.",
          );
        }
        return existingByRequest;
      }

      const mergedByProduct = new Map<
        string,
        { productId: string; qty: number; unitCostMinor: number | null }
      >();

      for (const item of input.items) {
        const normalizedCost = item.unitCostMinor ?? null;
        const prev = mergedByProduct.get(item.productId);
        if (prev) {
          if (prev.unitCostMinor !== normalizedCost) {
            throw new AppError(
              "VALIDATION_ERROR",
              "Duplicate product lines must have matching unit costs.",
            );
          }
          const nextQty = prev.qty + item.qty;
          if (!Number.isSafeInteger(nextQty) || nextQty > 1_000_000) {
            throw new AppError(
              "VALIDATION_ERROR",
              "Combined quantity exceeds supported limit.",
            );
          }
          prev.qty = nextQty;
        } else {
          mergedByProduct.set(item.productId, {
            productId: item.productId,
            qty: item.qty,
            unitCostMinor: normalizedCost,
          });
        }
      }

      let supplierId: string | null = null;
      let supplierNameSnapshot = "";
      if (input.supplierId) {
        const supplier = await tx.supplier.findUnique({
          where: { id: input.supplierId },
          select: { id: true, name: true },
        });
        if (!supplier) {
          throw new AppError("NOT_FOUND", "Supplier not found.");
        }
        supplierId = supplier.id;
        supplierNameSnapshot = supplier.name;
      }

      const mergedItems = Array.from(mergedByProduct.values()).sort((a, b) =>
        a.productId.localeCompare(b.productId),
      );
      const productIds = mergedItems.map((item) => item.productId);

      const products = await tx.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, sku: true, name: true, isBundle: true },
      });

      const productMap = new Map(products.map((p) => [p.id, p]));
      for (const item of mergedItems) {
        const product = productMap.get(item.productId);
        if (!product) {
          throw new AppError(
            "NOT_FOUND",
            `Product not found: ${item.productId}.`,
          );
        }
        if (product.isBundle) {
          throw new AppError(
            "CONFLICT",
            `Cannot receive stock for virtual bundle SKU "${product.sku}".`,
          );
        }
      }

      const receipt = await tx.stockReceipt.create({
        data: {
          receiptNo: input.receiptNo,
          requestId: input.requestId,
          supplierId,
          supplierNameSnapshot,
          status: "DRAFT",
          note: input.note,
          createdById: actor.id,
          items: {
            create: mergedItems.map((item) => {
              const product = productMap.get(item.productId)!;
              return {
                productId: product.id,
                skuSnapshot: product.sku,
                nameSnapshot: product.name,
                qty: item.qty,
                unitCostMinor: item.unitCostMinor,
              };
            }),
          },
        },
        include: STOCK_RECEIPT_INCLUDE,
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: "STOCK_RECEIPT_DRAFT_CREATED",
          entityType: "StockReceipt",
          entityId: receipt.id,
          metadata: {
            receiptNo: receipt.receiptNo,
            supplierId: receipt.supplierId,
            itemCount: receipt.items.length,
          },
        },
      });

      return receipt;
    });

    return mapStockReceipt(created);
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (isUniqueConstraintError(err)) {
      throw new AppError(
        "CONFLICT",
        "A stock receipt with this receipt number or request ID already exists.",
      );
    }
    throw err;
  }
}

export async function postStockReceipt(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  receiptId: string,
): Promise<StockReceiptDTO> {
  assertPermission(actor, "receiving:manage");

  const parsed = parseOrThrow(
    stockReceiptIdSchema.safeParse({ receiptId }),
    "Receipt ID is required.",
  );

  const posted = await prisma.$transaction(async (tx) => {
    const receipt = await tx.stockReceipt.findUnique({
      where: { id: parsed.receiptId },
      include: STOCK_RECEIPT_INCLUDE,
    });

    if (!receipt) {
      throw new AppError("NOT_FOUND", "Stock receipt not found.");
    }

    const updated = await tx.stockReceipt.updateMany({
      where: { id: receipt.id, status: "DRAFT" },
      data: {
        status: "RECEIVED",
        postedAt: new Date(),
        postedById: actor.id,
      },
    });

    if (updated.count !== 1) {
      throw new AppError(
        "CONFLICT",
        "Only draft receipts can be posted (this receipt is already posted or cancelled).",
      );
    }

    const sortedItems = [...receipt.items].sort((a, b) =>
      a.productId.localeCompare(b.productId),
    );

    for (const item of sortedItems) {
      await tx.product.update({
        where: { id: item.productId },
        data: { stockQty: { increment: item.qty } },
      });

      await tx.inventoryMovement.create({
        data: {
          productId: item.productId,
          delta: item.qty,
          reason: `STOCK_RECEIPT: ${receipt.receiptNo}`,
          actorId: actor.id,
        },
      });
    }

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "STOCK_RECEIPT_POSTED",
        entityType: "StockReceipt",
        entityId: receipt.id,
        metadata: {
          receiptNo: receipt.receiptNo,
          itemCount: receipt.items.length,
        },
      },
    });

    const reloaded = await tx.stockReceipt.findUniqueOrThrow({
      where: { id: receipt.id },
      include: STOCK_RECEIPT_INCLUDE,
    });

    return reloaded;
  });

  return mapStockReceipt(posted);
}

export async function cancelStockReceipt(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  receiptId: string,
): Promise<StockReceiptDTO> {
  assertPermission(actor, "receiving:manage");

  const parsed = parseOrThrow(
    stockReceiptIdSchema.safeParse({ receiptId }),
    "Receipt ID is required.",
  );

  const cancelled = await prisma.$transaction(async (tx) => {
    const receipt = await tx.stockReceipt.findUnique({
      where: { id: parsed.receiptId },
      select: { id: true, receiptNo: true, status: true },
    });

    if (!receipt) {
      throw new AppError("NOT_FOUND", "Stock receipt not found.");
    }

    const updated = await tx.stockReceipt.updateMany({
      where: { id: receipt.id, status: "DRAFT" },
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
      },
    });

    if (updated.count !== 1) {
      throw new AppError(
        "CONFLICT",
        "Posted or already cancelled receipts cannot be cancelled.",
      );
    }

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "STOCK_RECEIPT_CANCELLED",
        entityType: "StockReceipt",
        entityId: receipt.id,
        metadata: {
          receiptNo: receipt.receiptNo,
        },
      },
    });

    return tx.stockReceipt.findUniqueOrThrow({
      where: { id: receipt.id },
      include: STOCK_RECEIPT_INCLUDE,
    });
  });

  return mapStockReceipt(cancelled);
}

export async function listStockReceipts(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  opts?: { page?: number; pageSize?: number },
): Promise<StockReceiptDTO[]> {
  assertPermission(actor, "receiving:manage");

  const page = Math.max(1, Math.trunc(opts?.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(opts?.pageSize ?? 30)));

  const rows = await prisma.stockReceipt.findMany({
    include: STOCK_RECEIPT_INCLUDE,
    orderBy: [{ createdAt: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });

  return rows.map(mapStockReceipt);
}

export async function listLowStockReorderProducts(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  thresholdOverride?: number,
): Promise<LowStockProductDTO[]> {
  assertPermission(actor, "receiving:manage");

  if (thresholdOverride === undefined) {
    return prisma.$queryRaw<LowStockProductDTO[]>`
      SELECT
        "id",
        "sku",
        "name",
        "category",
        "stockQty",
        "priceMinor",
        "unitName",
        "lowStockThreshold"
      FROM "Product"
      WHERE "active" = true AND "stockQty" <= "lowStockThreshold"
      ORDER BY "stockQty" ASC, "name" ASC
      LIMIT 100
    `;
  }

  return prisma.product.findMany({
    where: {
      active: true,
      stockQty: { lte: thresholdOverride },
    },
    select: {
      id: true,
      sku: true,
      name: true,
      category: true,
      stockQty: true,
      priceMinor: true,
      unitName: true,
      lowStockThreshold: true,
    },
    orderBy: [{ stockQty: "asc" }, { name: "asc" }],
    take: 100,
  });
}
