import type { IngredientUnit, Prisma, PrismaClient } from "@/generated/prisma/client";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import { isWholeIngredientQuantity } from "@/modules/ingredients/schema";
import { lockProducts } from "@/modules/inventory/locks";
import { recipeProductIdSchema, recipePublishSchema, recipeYieldSchema } from "./schema";

const revisionInclude = {
  items: {
    orderBy: { ingredientId: "asc" },
    include: {
      ingredient: { select: { code: true, name: true, baseUnit: true, active: true } },
    },
  },
} satisfies Prisma.RecipeInclude;

type Revision = Prisma.RecipeGetPayload<{ include: typeof revisionInclude }>;

function toRecipeDTO(recipe: Revision) {
  return {
    id: recipe.id,
    productId: recipe.productId,
    version: recipe.version,
    expectedYield: recipe.expectedYield,
    active: recipe.active,
    createdAt: recipe.createdAt.toISOString(),
    items: recipe.items.map(({ ingredientId, ingredient, quantity }) => ({
      ingredientId,
      ...ingredient,
      quantity: quantity.toFixed(),
    })),
  };
}

export type RecipeDTO = ReturnType<typeof toRecipeDTO>;

export async function listRecipeRevisions(prisma: PrismaClient, actor: AuthUser, productId: string) {
  assertPermission(actor, "recipes:manage");
  const parsed = recipeProductIdSchema.safeParse(productId);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "กรุณาเลือกสินค้า");
  const recipes = await prisma.recipe.findMany({
    where: { productId: parsed.data },
    orderBy: { version: "desc" },
    include: revisionInclude,
  });
  return recipes.map(toRecipeDTO);
}

export async function listRecipeOptions(prisma: PrismaClient, actor: AuthUser) {
  assertPermission(actor, "recipes:manage");
  const [products, ingredients] = await Promise.all([
    prisma.product.findMany({
      where: { OR: [{ active: true, isBundle: false }, { recipes: { some: {} } }] },
      orderBy: [{ name: "asc" }, { sku: "asc" }],
      select: { id: true, name: true, sku: true, unitName: true, active: true, isBundle: true },
    }),
    prisma.ingredient.findMany({
      where: { active: true },
      orderBy: [{ name: "asc" }, { code: "asc" }],
      select: { id: true, name: true, code: true, baseUnit: true },
    }),
  ]);
  return { products, ingredients };
}

export type RecipeOptions = Awaited<ReturnType<typeof listRecipeOptions>>;

export async function publishRecipe(prisma: PrismaClient, actor: AuthUser, rawInput: unknown) {
  assertPermission(actor, "recipes:manage");
  const validated = recipePublishSchema.safeParse(rawInput);
  if (!validated.success) {
    throw new AppError("VALIDATION_ERROR", "ตรวจสอบจำนวนผลผลิตและรายการวัตถุดิบ");
  }
  const { productId, expectedYield, previousVersion, items } = validated.data;

  return prisma.$transaction(async (tx) => {
    const [product] = await lockProducts(tx, [productId]);
    if (!product) throw new AppError("NOT_FOUND", "ไม่พบสินค้าที่เลือก");
    const { active: productActive } = await tx.product.findUniqueOrThrow({
      where: { id: productId }, select: { active: true },
    });
    if (!productActive || product.isBundle) {
      throw new AppError("CONFLICT", "เผยแพร่สูตรได้เฉพาะสินค้าจริงที่เปิดใช้งาน");
    }

    const latest = await tx.recipe.findFirst({
      where: { productId },
      orderBy: { version: "desc" },
      select: { id: true, version: true, active: true },
    });
    if ((latest?.version ?? 0) !== previousVersion) {
      throw new AppError("CONFLICT", "มีสูตรเวอร์ชันใหม่แล้ว กรุณาโหลดสูตรล่าสุดก่อนเผยแพร่");
    }
    const version = previousVersion + 1;
    if (!recipeYieldSchema.safeParse(version).success) {
      throw new AppError("CONFLICT", "จำนวนเวอร์ชันสูตรถึงขีดจำกัด");
    }

    const ingredientIds = items.map(({ ingredientId }) => ingredientId);
    const ingredients = await tx.$queryRaw<Array<{
      id: string; name: string; active: boolean; baseUnit: IngredientUnit;
    }>>`
      SELECT "id", "name", "active", "baseUnit"
      FROM "Ingredient"
      WHERE "id" = ANY(${ingredientIds})
      ORDER BY "id" FOR NO KEY UPDATE
    `;
    if (ingredients.length !== items.length) throw new AppError("NOT_FOUND", "ไม่พบวัตถุดิบบางรายการ");
    const ingredientsById = new Map(ingredients.map((ingredient) => [ingredient.id, ingredient]));
    for (const item of items) {
      const ingredient = ingredientsById.get(item.ingredientId);
      if (!ingredient) throw new AppError("NOT_FOUND", "ไม่พบวัตถุดิบบางรายการ");
      if (!ingredient.active) {
        throw new AppError("CONFLICT", `วัตถุดิบ ${ingredient.name} ถูกปิดใช้งาน`);
      }
      if (ingredient.baseUnit === "PCS" && !isWholeIngredientQuantity(item.quantity)) {
        throw new AppError("VALIDATION_ERROR", `วัตถุดิบ ${ingredient.name} ต้องใช้จำนวนเต็มชิ้น`);
      }
    }

    if (latest?.active) {
      await tx.recipe.update({ where: { id: latest.id }, data: { active: false } });
    }
    const revision = await tx.recipe.create({
      data: {
        productId,
        version,
        expectedYield,
        createdById: actor.id,
        items: { create: items },
      },
      include: revisionInclude,
    });
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "RECIPE_PUBLISHED",
        entityType: "Recipe",
        entityId: revision.id,
        metadata: { productId, version, previousRecipeId: latest?.id ?? null, expectedYield, items },
      },
    });
    return toRecipeDTO(revision);
  });
}
