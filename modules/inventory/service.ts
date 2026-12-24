import type { PrismaClient } from "@/generated/prisma/client";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import { depositAtAverage, withdrawValue } from "@/modules/costing/valuation";
import { availableStock, lockPhysicalProducts } from "./locks";
import {
  adjustStockSchema,
  listMovementsSchema,
  type AdjustStockInput,
  type ListMovementsInput,
} from "./schema";

export interface InventoryMovementDTO {
  id: string;
  productId: string;
  delta: number;
  reason: string;
  saleId: string | null;
  actorId: string;
  actorUsername: string;
  createdAt: Date;
}

export interface AdjustStockResult {
  productId: string;
  stockQty: number;
  movement: InventoryMovementDTO;
}

export async function adjustStock(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: AdjustStockInput,
): Promise<AdjustStockResult> {
  assertPermission(actor, "inventory:adjust");

  const parsed = adjustStockSchema.safeParse(rawInput);
  if (!parsed.success) {
    const raw = parsed.error.flatten().fieldErrors;
    const fieldErrors: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (v && v.length > 0) fieldErrors[k] = v;
    }
    throw new AppError(
      "VALIDATION_ERROR",
      "Please check the stock adjustment fields.",
      fieldErrors,
    );
  }

  const input = parsed.data;

  return prisma.$transaction(async (tx) => {
    const [product] = await lockPhysicalProducts(tx, [input.productId]);

    let valueDeltaMinor: bigint | null;
    if (input.delta < 0) {
      if (((await availableStock(tx, [product])).get(product.id) ?? 0) < -input.delta) {
        throw new AppError("OUT_OF_STOCK", "จำนวนพร้อมขายไม่เพียงพอสำหรับปรับลด");
      }
      const cost = await withdrawValue(tx, product.id, -input.delta);
      valueDeltaMinor = cost === null ? null : -cost;
      const deductQty = Math.abs(input.delta);
      const result = await tx.product.updateMany({
        where: {
          id: input.productId,
          stockQty: { gte: deductQty },
        },
        data: {
          stockQty: { decrement: deductQty },
        },
      });

      if (result.count !== 1) {
        throw new AppError(
          "OUT_OF_STOCK",
          `Insufficient stock for adjustment (available: ${product.stockQty}).`,
        );
      }
    } else {
      valueDeltaMinor = await depositAtAverage(tx, product.id, input.delta, input.valueMinor);
      await tx.product.update({
        where: { id: input.productId },
        data: {
          stockQty: { increment: input.delta },
        },
      });
    }

    const updatedProduct = await tx.product.findUniqueOrThrow({
      where: { id: input.productId },
      select: { id: true, stockQty: true },
    });

    const movement = await tx.inventoryMovement.create({
      data: {
        productId: input.productId,
        delta: input.delta,
        createdAt: new Date(),
        valueDeltaMinor,
        reason: `ADJUSTMENT: ${input.reason}`,
        actorId: actor.id,
      },
      select: {
        id: true,
        productId: true,
        delta: true,
        reason: true,
        saleId: true,
        actorId: true,
        createdAt: true,
        actor: { select: { username: true } },
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "STOCK_ADJUSTED",
        entityType: "Product",
        entityId: input.productId,
        metadata: {
          sku: product.sku,
          delta: input.delta,
          valueDeltaMinor: valueDeltaMinor?.toString() ?? null,
          newStockQty: updatedProduct.stockQty,
          reason: input.reason,
        },
      },
    });

    return {
      productId: updatedProduct.id,
      stockQty: updatedProduct.stockQty,
      movement: {
        id: movement.id,
        productId: movement.productId,
        delta: movement.delta,
        reason: movement.reason,
        saleId: movement.saleId,
        actorId: movement.actorId,
        actorUsername: movement.actor.username,
        createdAt: movement.createdAt,
      },
    };
  });
}

export async function listInventoryMovements(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: ListMovementsInput,
): Promise<InventoryMovementDTO[]> {
  assertPermission(actor, "products:read");

  const parsed = listMovementsSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError("VALIDATION_ERROR", "Invalid movement query.");
  }

  const rows = await prisma.inventoryMovement.findMany({
    where: { productId: parsed.data.productId },
    select: {
      id: true,
      productId: true,
      delta: true,
      reason: true,
      saleId: true,
      actorId: true,
      createdAt: true,
      actor: { select: { username: true } },
    },
    orderBy: [{ createdAt: "desc" }],
    take: parsed.data.limit,
  });

  return rows.map((row) => ({
    id: row.id,
    productId: row.productId,
    delta: row.delta,
    reason: row.reason,
    saleId: row.saleId,
    actorId: row.actorId,
    actorUsername: row.actor.username,
    createdAt: row.createdAt,
  }));
}
