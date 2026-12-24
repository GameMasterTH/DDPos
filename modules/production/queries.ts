import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { assertPermission } from "@/lib/server/authorization";
import type { AuthUser } from "@/lib/server/session";
import { getBangkokDateString } from "@/lib/time";
import { ingredientUnitSchema } from "@/modules/ingredients/schema";
import { z } from "zod";

const PAGE_SIZE = 25;
const batchListSelect = {
  id: true,
  status: true,
  recipeSnapshot: true,
  plannedYield: true,
  createdAt: true,
} satisfies Prisma.ProductionBatchSelect;

const batchDetailSelect = {
  ...batchListSelect,
  actualYield: true,
  waste: true,
  totalCostMinor: true,
  startedAt: true,
  completedAt: true,
  items: {
    orderBy: { ingredientId: "asc" },
    select: {
      ingredientId: true,
      ingredient: { select: { active: true } },
      plannedQuantity: true,
      consumedQuantity: true,
      costMinor: true,
      movements: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          lotId: true,
          quantityDelta: true,
          valueDeltaMinor: true,
          reason: true,
          originalMovementId: true,
          correctionReason: true,
          lot: { select: { receiptItem: { select: { supplierLot: true, expiresAt: true } } } },
        },
      },
    },
  },
} satisfies Prisma.ProductionBatchSelect;

const snapshotSchema = z.object({
  recipeId: z.string(),
  version: z.number(),
  expectedYield: z.number(),
  productId: z.string(),
  sku: z.string(),
  name: z.string(),
  unitName: z.string(),
  items: z.array(z.object({
    ingredientId: z.string(),
    code: z.string(),
    name: z.string(),
    quantity: z.string(),
    baseUnit: ingredientUnitSchema,
  })),
});

type ListedBatch = Prisma.ProductionBatchGetPayload<{ select: typeof batchListSelect }>;

function describeBatch({ id, status, plannedYield, recipeSnapshot, createdAt }: ListedBatch) {
  const snapshot = snapshotSchema.safeParse(recipeSnapshot);
  return {
    id,
    status,
    plannedYield,
    createdAt: createdAt.toISOString(),
    recipe: snapshot.success ? snapshot.data : null,
  };
}

export async function getProductionWorkspace(
  prisma: PrismaClient,
  actor: AuthUser,
  options: { page: number; batchId?: string },
) {
  assertPermission(actor, "production:manage");
  const { page, batchId } = options;

  return prisma.$transaction(async (tx) => {
    const recipeRows = await tx.recipe.findMany({
      where: {
        active: true,
        product: { active: true, isBundle: false },
        items: { some: {}, none: { ingredient: { active: false } } },
      },
      orderBy: [{ product: { name: "asc" } }, { productId: "asc" }],
      select: {
        id: true,
        version: true,
        expectedYield: true,
        product: { select: { sku: true, name: true, unitName: true } },
        items: {
          orderBy: { ingredientId: "asc" },
          select: {
            ingredientId: true,
            quantity: true,
            ingredient: { select: { code: true, name: true, baseUnit: true } },
          },
        },
      },
    });
    const recipes = recipeRows.map(({ items, ...recipe }) => ({
      ...recipe,
      items: items.map(({ ingredient, ingredientId, quantity }) => ({
        ...ingredient,
        ingredientId,
        quantity: quantity.toFixed(),
      })),
    }));

    const rows = await tx.productionBatch.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE + 1,
      select: batchListSelect,
    });
    const batches = rows.slice(0, PAGE_SIZE).map((row) => {
      const { recipe, ...entry } = describeBatch(row);
      return { ...entry, recipe: recipe ? { name: recipe.name, version: recipe.version } : null };
    });
    const selectedId = batchId ?? batches[0]?.id;
    const batch = selectedId && await tx.productionBatch.findUnique({
      where: { id: selectedId },
      select: batchDetailSelect,
    });
    if (!batch) {
      return { batches, recipes, batch: null, lots: [], hasNextPage: rows.length > PAGE_SIZE };
    }

    const today = getBangkokDateString();
    const lotRows = batch.status === "PLANNED" ? await tx.ingredientLot.findMany({
      where: {
        ingredientId: { in: batch.items.map(({ ingredientId }) => ingredientId) },
        ingredient: { active: true },
        quantity: { gt: 0 },
        receiptItem: {
          OR: [{ expiresAt: null }, { expiresAt: { gte: new Date(`${today}T00:00:00.000Z`) } }],
        },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        ingredientId: true,
        quantity: true,
        receiptItem: { select: { supplierLot: true, expiresAt: true } },
      },
    }) : [];

    return {
      batches,
      recipes,
      hasNextPage: rows.length > PAGE_SIZE,
      batch: {
        ...describeBatch(batch),
        actualYield: batch.actualYield,
        waste: batch.waste,
        totalCostMinor: batch.totalCostMinor?.toString() ?? null,
        startedAt: batch.startedAt?.toISOString() ?? null,
        completedAt: batch.completedAt?.toISOString() ?? null,
        items: batch.items.map((item) => {
          const returned = new Map<string, Prisma.Decimal>();
          for (const movement of item.movements) {
            const original = movement.originalMovementId;
            if (!original) continue;
            returned.set(original, movement.quantityDelta.plus(returned.get(original) ?? 0));
          }
          return {
            ingredientId: item.ingredientId,
            active: item.ingredient.active,
            plannedQuantity: item.plannedQuantity.toFixed(),
            consumedQuantity: item.consumedQuantity.toFixed(),
            costMinor: item.costMinor.toString(),
            movements: item.movements.map(({ lot, quantityDelta, ...movement }) => {
              const expiresAt = lot.receiptItem.expiresAt?.toISOString().slice(0, 10) ?? null;
              const remaining = quantityDelta.negated().minus(returned.get(movement.id) ?? 0);
              const canReturn = batch.status === "IN_PROGRESS" && item.ingredient.active &&
                movement.reason === "PRODUCTION_USE" && remaining.gt(0) && (!expiresAt || expiresAt >= today);
              return {
                ...movement,
                quantityDelta: quantityDelta.toFixed(),
                supplierLot: lot.receiptItem.supplierLot,
                expiresAt,
                returnableQuantity: canReturn ? remaining.toFixed() : null,
              };
            }),
          };
        }),
      },
      lots: lotRows.map(({ receiptItem, quantity, ...lot }) => ({
        ...lot,
        quantity: quantity.toFixed(),
        supplierLot: receiptItem.supplierLot,
        expiresAt: receiptItem.expiresAt?.toISOString().slice(0, 10) ?? null,
      })),
    };
  }, { isolationLevel: "RepeatableRead" });
}

export type ProductionWorkspace = Awaited<ReturnType<typeof getProductionWorkspace>>;
