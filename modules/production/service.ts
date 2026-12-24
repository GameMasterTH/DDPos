import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { AppError } from "@/lib/server/errors";
import { getBangkokDateString } from "@/lib/time";
import { MAX_INGREDIENT_QUANTITY } from "@/modules/ingredients/schema";
import { lockPhysicalProducts } from "@/modules/inventory/locks";
import { scaleRecipeQuantities } from "@/modules/recipes/schema";
import { type Actor, type Tx, lockBatch, productionOperation } from "./operations";
import { allocateCost } from "@/modules/costing/calculator";
import { depositValue } from "@/modules/costing/valuation";
import { completeBatchSchema, startBatchSchema, planBatchSchema, returnIngredientSchema } from "./schema";

const MAX_BIGINT = BigInt("9223372036854775807");

async function outputProduct(tx: Tx, id: string) {
  await lockPhysicalProducts(tx, [id]);
  const product = await tx.product.findUniqueOrThrow({ where: { id } });
  if (!product.active) throw new AppError("CONFLICT", "สินค้าสำเร็จรูปถูกปิดใช้งาน");
  return product;
}

async function lockIngredients(tx: Tx, ids: string[]) {
  await tx.$queryRaw`
    SELECT id FROM "Ingredient" WHERE id = ANY(${ids}) ORDER BY id FOR NO KEY UPDATE
  `;
  const ingredients = await tx.ingredient.findMany({ where: { id: { in: ids } } });
  if (ingredients.length !== ids.length || ingredients.some((i) => !i.active)) {
    throw new AppError("CONFLICT", "วัตถุดิบในสูตรบางรายการไม่พร้อมใช้งาน");
  }
  return new Map(ingredients.map((i) => [i.id, i]));
}

export function planBatch(prisma: PrismaClient, actor: Actor, raw: unknown) {
  return productionOperation(prisma, actor, raw, planBatchSchema, "PRODUCTION_PLANNED", async (tx, input) => {
    const where = { id: input.recipeId };
    const selected = await tx.recipe.findUnique({ where, select: { productId: true } });
    if (!selected) throw new AppError("NOT_FOUND", "ไม่พบสูตร");
    // Publication and planning serialize on the same product, then ingredients.
    const product = await outputProduct(tx, selected.productId);
    const recipe = await tx.recipe.findUniqueOrThrow({
      where, include: { items: { orderBy: { ingredientId: "asc" } } },
    });
    if (!recipe.active || recipe.productId !== product.id || !recipe.items.length) {
      throw new AppError("CONFLICT", "กรุณาเลือกสูตรปัจจุบันที่มีวัตถุดิบ");
    }
    const ingredients = await lockIngredients(tx, recipe.items.map((i) => i.ingredientId));
    const items = recipe.items.map(({ ingredientId, quantity }) => {
      const { code, name, baseUnit } = ingredients.get(ingredientId)!;
      return { ingredientId, code, name, baseUnit, quantity: quantity.toFixed() };
    });
    const scaled = scaleRecipeQuantities(recipe.expectedYield, input.plannedYield, items);
    if (!scaled.ok) throw new AppError("VALIDATION_ERROR", "ไม่สามารถปรับสัดส่วนสูตรที่ความละเอียดของหน่วยนี้ได้");
    const batch = await tx.productionBatch.create({
      data: {
        recipeId: recipe.id, plannedYield: input.plannedYield,
        recipeSnapshot: {
          recipeId: recipe.id, version: recipe.version, expectedYield: recipe.expectedYield,
          productId: product.id, sku: product.sku, name: product.name, unitName: product.unitName, items,
        },
        items: { create: items.map(({ ingredientId }, index) => ({
          ingredientId, plannedQuantity: scaled.quantities[index],
        })) },
      },
    });
    return {
      batchId: batch.id, status: batch.status,
      metadata: { recipeId: recipe.id, version: recipe.version, plannedYield: batch.plannedYield },
    };
  });
}

function thousandths(q: Prisma.Decimal) {
  return BigInt(q.mul(1000).toFixed(0));
}

function assertUsableDate(expiresAt: Date | null, today: string) {
  // Receipt expiry is a date-only field stored at UTC midnight.
  if (expiresAt && expiresAt.toISOString().slice(0, 10) < today) {
    throw new AppError("CONFLICT", "ล็อตวัตถุดิบหมดอายุแล้ว");
  }
}

export function startBatch(prisma: PrismaClient, actor: Actor, raw: unknown) {
  return productionOperation(prisma, actor, raw, startBatchSchema, "PRODUCTION_STARTED", async (tx, input, user) => {
    const batch = await lockBatch(tx, input.batchId, "PLANNED");
    // Recheck the output before consuming any lots. Keep the same Product
    // then Ingredient lock order as planning and recipe publication.
    await outputProduct(tx, batch.recipe.productId);
    const ingredients = await lockIngredients(tx, batch.items.map(i => i.ingredientId));
    const ids = input.consumptions.map(row => row.lotId);
    await tx.$queryRaw`SELECT id FROM "IngredientLot" WHERE id = ANY(${ids}) ORDER BY id FOR NO KEY UPDATE`;
    const lots = await tx.ingredientLot.findMany({
      where: { id: { in: ids } },
      include: { receiptItem: { include: { receipt: { select: { status: true } } } } },
    });
    const totals = new Map(batch.items.map(item => [item.ingredientId, {
      id: item.id, consumedQuantity: new Prisma.Decimal(0), costMinor: BigInt(0),
    }]));
    const today = getBangkokDateString();
    const uses = input.consumptions.map(row => {
      const lot = lots.find(l => l.id === row.lotId);
      const ingredient = lot && ingredients.get(lot.ingredientId);
      const quantity = new Prisma.Decimal(row.quantity);
      if (!lot || !ingredient || lot.receiptItem.receipt.status !== "RECEIVED"
          || (ingredient.baseUnit === "PCS" && !quantity.isInteger())) {
        throw new AppError("VALIDATION_ERROR", "ตรวจสอบล็อตและหน่วยวัตถุดิบ");
      }
      assertUsableDate(lot.receiptItem.expiresAt, today);
      if (quantity.gt(lot.quantity)) throw new AppError("OUT_OF_STOCK", "วัตถุดิบในล็อตไม่เพียงพอ");
      const cost = allocateCost(BigInt(lot.totalValueMinor), thousandths(quantity), thousandths(lot.quantity));
      const item = totals.get(ingredient.id)!;
      item.consumedQuantity = item.consumedQuantity.plus(quantity);
      item.costMinor += cost;
      return {
        lotId: lot.id, ingredientId: ingredient.id, batchItemId: item.id, quantityDelta: quantity.negated(),
        valueDeltaMinor: -Number(cost), actorId: user.id, reason: "PRODUCTION_USE",
      };
    });
    let totalCostMinor = BigInt(0);
    if ([...totals.values()].some(({ consumedQuantity }) => consumedQuantity.isZero())) {
      throw new AppError("VALIDATION_ERROR", "กรุณาระบุวัตถุดิบให้ครบสูตร");
    }
    for (const [ingredientId, { id, consumedQuantity, costMinor }] of totals) {
      const ingredient = ingredients.get(ingredientId)!;
      if (ingredient.quantity.lt(consumedQuantity) || ingredient.totalValueMinor < costMinor) {
        throw new AppError("CONFLICT", "ตรวจสอบยอดคงเหลือวัตถุดิบ");
      }
      totalCostMinor += costMinor;
      await tx.ingredient.update({ where: { id: ingredientId }, data: {
        quantity: { decrement: consumedQuantity }, totalValueMinor: { decrement: costMinor },
      } });
      await tx.productionBatchItem.update({ where: { id }, data: { consumedQuantity, costMinor } });
    }
    for (const use of uses) {
      await tx.ingredientLot.update({ where: { id: use.lotId }, data: {
        quantity: { increment: use.quantityDelta }, totalValueMinor: { increment: use.valueDeltaMinor },
      } });
    }
    await tx.ingredientMovement.createMany({ data: uses });
    await tx.productionBatch.update({ where: { id: batch.id }, data: {
      status: "IN_PROGRESS", startedAt: new Date(), totalCostMinor,
    } });
    return { batchId: batch.id, status: "IN_PROGRESS", metadata: {
      totalCostMinor: totalCostMinor.toString(), consumptions: input.consumptions,
    } };
  });
}

export function returnIngredient(prisma: PrismaClient, actor: Actor, raw: unknown) {
  return productionOperation(prisma, actor, raw, returnIngredientSchema, "PRODUCTION_INGREDIENT_RETURNED", async (tx, input, user) => {
    const batch = await lockBatch(tx, input.batchId, "IN_PROGRESS");
    const original = await tx.ingredientMovement.findFirst({
      where: { id: input.originalMovementId, reason: "PRODUCTION_USE", batchItem: { batchId: batch.id } },
    });
    if (!original?.batchItemId) throw new AppError("NOT_FOUND", "ไม่พบรายการเบิกของรอบผลิตนี้");
    const ingredient = (await lockIngredients(tx, [original.ingredientId])).get(original.ingredientId)!;
    const quantity = new Prisma.Decimal(input.quantity);
    if (ingredient.baseUnit === "PCS" && !quantity.isInteger()) {
      throw new AppError("VALIDATION_ERROR", "วัตถุดิบหน่วยชิ้นต้องคืนเป็นจำนวนเต็ม");
    }

    await tx.$queryRaw`SELECT id FROM "IngredientLot" WHERE id = ${original.lotId} FOR NO KEY UPDATE`;
    const lot = await tx.ingredientLot.findUniqueOrThrow({
      where: { id: original.lotId },
      include: { receiptItem: { select: { expiresAt: true } } },
    });
    assertUsableDate(lot.receiptItem.expiresAt, getBangkokDateString());
    const { _sum: returned } = await tx.ingredientMovement.aggregate({
      where: { originalMovementId: original.id },
      _sum: { quantityDelta: true, valueDeltaMinor: true },
    });
    // The batch lock serializes returns and completion. Price the return against
    // the original issue residual so a full return restores the exact issued cost.
    const remainingQuantity = original.quantityDelta.negated().minus(returned.quantityDelta ?? 0);
    if (quantity.gt(remainingQuantity)) throw new AppError("CONFLICT", "จำนวนคืนเกินยอดเบิกที่ยังไม่ได้คืน");
    const remainingCost = BigInt(-original.valueDeltaMinor - (returned.valueDeltaMinor ?? 0));
    const cost = allocateCost(remainingCost, thousandths(quantity), thousandths(remainingQuantity));
    if (ingredient.quantity.plus(quantity).gt(MAX_INGREDIENT_QUANTITY) || ingredient.totalValueMinor + cost > MAX_BIGINT) {
      throw new AppError("CONFLICT", "ยอดวัตถุดิบหลังคืนเกินขีดจำกัดที่รองรับ");
    }

    await tx.ingredient.update({
      where: { id: ingredient.id },
      data: { quantity: { increment: quantity }, totalValueMinor: { increment: cost } },
    });
    await tx.ingredientLot.update({
      where: { id: lot.id },
      data: { quantity: { increment: quantity }, totalValueMinor: { increment: Number(cost) } },
    });
    const movement = await tx.ingredientMovement.create({
      data: {
        ingredientId: ingredient.id,
        lotId: lot.id,
        batchItemId: original.batchItemId,
        originalMovementId: original.id,
        quantityDelta: quantity,
        valueDeltaMinor: Number(cost),
        reason: "PRODUCTION_RETURN",
        correctionReason: input.reason,
        actorId: user.id,
      },
      select: { id: true },
    });
    await tx.productionBatchItem.update({
      where: { id: original.batchItemId },
      data: { consumedQuantity: { decrement: quantity }, costMinor: { decrement: cost } },
    });
    await tx.productionBatch.update({
      where: { id: batch.id },
      data: { totalCostMinor: { decrement: cost } },
    });
    return {
      batchId: batch.id,
      status: "IN_PROGRESS",
      metadata: {
        movementId: movement.id, originalMovementId: original.id, lotId: lot.id,
        quantity: input.quantity, costMinor: cost.toString(), reason: input.reason,
      },
    };
  });
}

export function completeBatch(prisma: PrismaClient, actor: Actor, raw: unknown) {
  return productionOperation(prisma, actor, raw, completeBatchSchema, "PRODUCTION_COMPLETED", async (tx, input, user) => {
    const { batchId, actualYield, waste } = input;
    const batch = await lockBatch(tx, batchId, "IN_PROGRESS");
    if (actualYield > 0) {
      if (batch.items.some(({ consumedQuantity }) => consumedQuantity.isZero())) {
        throw new AppError("CONFLICT", "ผลผลิตที่จะขายต้องมีวัตถุดิบใช้จริงครบสูตรหลังหักคืน");
      }
      const product = await outputProduct(tx, batch.recipe.productId);
      const productId = product.id;
      if (product.stockQty + actualYield > 2147483647) throw new AppError("VALIDATION_ERROR", "สินค้าเกินจำนวนสูงสุด");
      const valueDeltaMinor = await depositValue(tx, productId, batch.totalCostMinor);
      if (valueDeltaMinor === null) throw new AppError("CONFLICT", "ต้องตรวจสอบยอดเปิดและเปิดใช้ต้นทุนสินค้าก่อน");
      await tx.product.update({ where: { id: productId }, data: { stockQty: { increment: actualYield } } });
      await tx.inventoryMovement.create({ data: {
        createdAt: new Date(), productId, batchId, actorId: user.id, delta: actualYield, valueDeltaMinor, reason: "PRODUCTION_OUTPUT",
      } });
    }
    await tx.productionBatch.update({ where: { id: batchId }, data: {
      actualYield, waste, completedAt: new Date(), status: "COMPLETED",
    } });
    return { batchId, status: "COMPLETED", metadata: { actualYield, waste, totalCostMinor: batch.totalCostMinor!.toString() } };
  });
}

