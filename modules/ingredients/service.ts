import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import type { z } from "zod";
import {
  createIngredientSchema,
  draftIngredientReceiptSchema,
  ingredientIdSchema,
  ingredientReceiptIdSchema,
  isWholeIngredientQuantity,
  MAX_INGREDIENT_QUANTITY,
  postIngredientReceiptSchema,
  setIngredientActiveSchema,
} from "./schema";

const MAX_BIGINT = BigInt("9223372036854775807");
const receiptInclude = {
  items: { include: { lot: { select: { id: true } } }, orderBy: { id: "asc" } },
} as const satisfies Prisma.IngredientReceiptInclude;

type ReceiptRow = Prisma.IngredientReceiptGetPayload<{ include: typeof receiptInclude }>;

function ingredientDto(ingredient: Prisma.IngredientGetPayload<object>) {
  return {
    id: ingredient.id,
    code: ingredient.code,
    name: ingredient.name,
    baseUnit: ingredient.baseUnit,
    active: ingredient.active,
    quantity: ingredient.quantity.toFixed(),
    lowStockThreshold: ingredient.lowStockThreshold.toFixed(),
    totalValueMinor: ingredient.totalValueMinor.toString(),
    lowStock: ingredient.quantity.lte(ingredient.lowStockThreshold),
  };
}

function receiptDto(receipt: ReceiptRow) {
  return {
    id: receipt.id,
    opening: receipt.opening,
    supplierId: receipt.supplierId,
    status: receipt.status,
    createdAt: receipt.createdAt.toISOString(),
    postedAt: receipt.postedAt?.toISOString() ?? null,
    cancelledAt: receipt.cancelledAt?.toISOString() ?? null,
    items: receipt.items.map((item) => ({
      id: item.id,
      ingredientId: item.ingredientId,
      quantity: item.quantity.toFixed(),
      totalCostMinor: item.totalCostMinor,
      supplierLot: item.supplierLot,
      expiresAt: item.expiresAt?.toISOString().slice(0, 10) ?? null,
      lotId: item.lot?.id ?? null,
    })),
  };
}

export type IngredientDTO = ReturnType<typeof ingredientDto>;
export type IngredientReceiptDTO = ReturnType<typeof receiptDto>;
export type IngredientReconciliation = Awaited<ReturnType<typeof reconcileIngredient>>;

function parse<T>(result: z.ZodSafeParseResult<T>): T {
  if (result.success) return result.data;
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const field = issue.path.join(".");
    (fieldErrors[field] ??= []).push(issue.message);
  }
  throw new AppError("VALIDATION_ERROR", result.error.issues[0].message, fieldErrors);
}

function isUniqueConflict(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function fingerprint(payload: object) {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function draftContentFingerprint(
  opening: boolean,
  supplierId: string | null,
  items: {
    ingredientId: string;
    quantity: string;
    totalCostMinor: number;
    supplierLot: string | null;
    expiresAt: string | null;
  }[],
) {
  const canonicalLines = items.map(({ ingredientId, quantity, totalCostMinor, supplierLot, expiresAt }) =>
    JSON.stringify({ ingredientId, quantity, totalCostMinor, supplierLot, expiresAt })).sort();
  return fingerprint({ opening, supplierId, items: canonicalLines });
}

function assertDraftContent(receipt: ReceiptRow) {
  const actual = draftContentFingerprint(receipt.opening, receipt.supplierId, receipt.items.map((item) => ({
    ingredientId: item.ingredientId,
    quantity: item.quantity.toFixed(),
    totalCostMinor: item.totalCostMinor,
    supplierLot: item.supplierLot,
    expiresAt: item.expiresAt?.toISOString().slice(0, 10) ?? null,
  })));
  if (receipt.draftFingerprint !== actual) {
    throw new AppError("CONFLICT", "ข้อมูลในเอกสารเปลี่ยนไป กรุณาตรวจสอบก่อนรับเข้า");
  }
}

function assertDraft(receipt: ReceiptRow) {
  if (receipt.status !== "DRAFT") {
    throw new AppError("CONFLICT", "เอกสารนี้รับเข้าหรือยกเลิกไปแล้ว");
  }
}

type LockedIngredient = Pick<
  Prisma.IngredientGetPayload<object>,
  "id" | "code" | "baseUnit" | "active" | "quantity" | "totalValueMinor"
>;

async function lockIngredients(tx: Prisma.TransactionClient, ids: string[]) {
  return tx.$queryRaw<LockedIngredient[]>`
    SELECT "id", "code", "baseUnit", "active", "quantity", "totalValueMinor"
    FROM "Ingredient" WHERE "id" = ANY(${ids})
    ORDER BY "id" FOR NO KEY UPDATE
  `;
}

async function lockReceipt(tx: Prisma.TransactionClient, id: string) {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "IngredientReceipt" WHERE "id" = ${id} FOR NO KEY UPDATE
  `;
  if (locked.length !== 1) throw new AppError("NOT_FOUND", "ไม่พบเอกสารรับวัตถุดิบ");
  return tx.ingredientReceipt.findUniqueOrThrow({ where: { id }, include: receiptInclude });
}

function assertReceivable(
  ingredient: { code: string; baseUnit: LockedIngredient["baseUnit"]; active: boolean } | undefined,
  quantity: string,
) {
  if (!ingredient) throw new AppError("NOT_FOUND", "ไม่พบวัตถุดิบ");
  if (!ingredient.active) throw new AppError("CONFLICT", `วัตถุดิบ ${ingredient.code} หยุดใช้งานแล้ว`);
  if (ingredient.baseUnit === "PCS" && !isWholeIngredientQuantity(quantity)) {
    throw new AppError("VALIDATION_ERROR", `วัตถุดิบ ${ingredient.code} ต้องรับเป็นจำนวนชิ้นเต็ม`);
  }
}

export async function listIngredients(prisma: PrismaClient, actor: AuthUser | null | undefined) {
  assertPermission(actor, "ingredients:manage");
  const rows = await prisma.ingredient.findMany({ orderBy: { code: "asc" } });
  return rows.map(ingredientDto);
}

export async function listIngredientReceipts(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  page = 1,
) {
  assertPermission(actor, "ingredients:manage");
  const pageSize = 25;
  const [rows, total] = await prisma.$transaction([
    prisma.ingredientReceipt.findMany({
      include: receiptInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.ingredientReceipt.count(),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  return { receipts: rows.map(receiptDto), hasNextPage: total > page * pageSize };
}

export async function reconcileIngredient(prisma: PrismaClient, actor: AuthUser | null | undefined, rawInput: unknown) {
  assertPermission(actor, "ingredients:manage");
  const { ingredientId } = parse(ingredientIdSchema.safeParse(rawInput));
  return prisma.$transaction(async (tx) => {
    const ingredient = await tx.ingredient.findUnique({ where: { id: ingredientId } });
    if (!ingredient) throw new AppError("NOT_FOUND", "ไม่พบวัตถุดิบ");

    const lots = await tx.$queryRaw<Array<{
      lotId: string;
      supplierLot: string | null;
      expiresAt: string | null;
      quantity: Prisma.Decimal;
      totalValueMinor: number;
      reconciled: boolean;
    }>>`
      SELECT l."id" AS "lotId", r."supplierLot", to_char(r."expiresAt", 'YYYY-MM-DD') AS "expiresAt",
        l."quantity", l."totalValueMinor",
        l."quantity" = COALESCE(SUM(m."quantityDelta"), 0)
          AND l."totalValueMinor" = COALESCE(SUM(m."valueDeltaMinor"), 0)
          AND h.status = 'RECEIVED'
          AND COUNT(*) FILTER (
            WHERE m.reason = CASE WHEN h.opening THEN 'OPENING' ELSE 'RECEIPT' END
              AND m."quantityDelta" = r.quantity AND m."valueDeltaMinor" = r."totalCostMinor"
              AND m."actorId" = h."postedById"
          ) = 1
          AND (l."quantity" <> 0 OR l."totalValueMinor" = 0) AS "reconciled"
      FROM "IngredientLot" l JOIN "IngredientReceiptItem" r ON r."id" = l."receiptItemId"
      JOIN "IngredientReceipt" h ON h.id = r."receiptId"
      LEFT JOIN "IngredientMovement" m ON m."lotId" = l."id"
      WHERE l."ingredientId" = ${ingredientId}
      GROUP BY l."id", r."id", h.id
      ORDER BY l."createdAt" DESC, l."id"
    `;
    const receivedLines = await tx.ingredientReceiptItem.count({
      where: { ingredientId, receipt: { status: "RECEIVED" } },
    });
    const lotQuantity = lots.reduce((total, lot) => total.plus(lot.quantity), new Prisma.Decimal(0));
    const lotValue = lots.reduce((total, lot) => total + BigInt(lot.totalValueMinor), BigInt(0));
    return {
      ingredient: ingredientDto(ingredient),
      reconciled: ingredient.quantity.eq(lotQuantity) && ingredient.totalValueMinor === lotValue
        && lots.length === receivedLines && lots.every((lot) => lot.reconciled),
      lots: lots.map((lot) => ({ ...lot, quantity: lot.quantity.toFixed() })),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function createIngredient(prisma: PrismaClient, actor: AuthUser | null | undefined, rawInput: unknown) {
  assertPermission(actor, "ingredients:manage");
  const input = parse(createIngredientSchema.safeParse(rawInput));
  try {
    return await prisma.$transaction(async (tx) => {
      const ingredient = await tx.ingredient.create({ data: input });
      await tx.auditLog.create({
        data: {
          actorId: actor.id, action: "INGREDIENT_CREATED", entityType: "Ingredient", entityId: ingredient.id,
          metadata: input,
        },
      });
      return ingredientDto(ingredient);
    });
  } catch (error) {
    if (isUniqueConflict(error)) throw new AppError("CONFLICT", "รหัสวัตถุดิบนี้มีอยู่แล้ว");
    throw error;
  }
}

export async function setIngredientActive(prisma: PrismaClient, actor: AuthUser | null | undefined, rawInput: unknown) {
  assertPermission(actor, "ingredients:manage");
  const input = parse(setIngredientActiveSchema.safeParse(rawInput));
  return prisma.$transaction(async (tx) => {
    const [locked] = await lockIngredients(tx, [input.id]);
    if (!locked) throw new AppError("NOT_FOUND", "ไม่พบวัตถุดิบ");
    if (locked.active === input.active) {
      return ingredientDto(await tx.ingredient.findUniqueOrThrow({ where: { id: input.id } }));
    }
    const ingredient = await tx.ingredient.update({ where: { id: input.id }, data: { active: input.active } });
    await tx.auditLog.create({
      data: {
        actorId: actor.id, action: "INGREDIENT_STATUS_UPDATED", entityType: "Ingredient", entityId: ingredient.id,
        metadata: { active: input.active },
      },
    });
    return ingredientDto(ingredient);
  });
}

export async function createIngredientReceiptDraft(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: unknown,
) {
  assertPermission(actor, "ingredients:manage");
  const actorId = actor.id;
  const input = parse(draftIngredientReceiptSchema.safeParse(rawInput));
  const items = input.items.map((item) => ({
    ingredientId: item.ingredientId,
    quantity: item.quantity,
    totalCostMinor: item.totalCostMinor,
    supplierLot: item.supplierLot ?? null,
    expiresAt: item.expiresAt ?? null,
  }));
  const draftFingerprint = draftContentFingerprint(input.opening, input.supplierId, items);

  function existingDraft(receipt: ReceiptRow) {
    if (receipt.draftFingerprint !== draftFingerprint || receipt.createdById !== actorId) {
      throw new AppError("CONFLICT", "รหัสคำขอนี้ถูกใช้กับเอกสารอื่นแล้ว");
    }
    assertDraftContent(receipt);
    return receiptDto(receipt);
  }

  const findDraft = (client: Prisma.TransactionClient) => client.ingredientReceipt.findUnique({
    where: { draftRequestId: input.requestId }, include: receiptInclude,
  });

  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await findDraft(tx);
      if (existing) return existingDraft(existing);

      if (input.supplierId && !await tx.supplier.findFirst({ where: { id: input.supplierId, active: true } })) {
        throw new AppError("CONFLICT", "ผู้จำหน่ายไม่พร้อมใช้งาน");
      }

      const ingredientRows = await tx.ingredient.findMany({
        where: { id: { in: items.map((item) => item.ingredientId) } },
        select: { id: true, code: true, active: true, baseUnit: true },
      });
      const ingredients = new Map(ingredientRows.map((row) => [row.id, row]));
      for (const item of items) assertReceivable(ingredients.get(item.ingredientId), item.quantity);

      const receipt = await tx.ingredientReceipt.create({
        data: {
          opening: input.opening,
          supplierId: input.supplierId,
          draftRequestId: input.requestId,
          draftFingerprint,
          status: "DRAFT",
          createdById: actor.id,
          items: {
            create: items.map(({ expiresAt, ...item }) => ({
              ...item,
              expiresAt: expiresAt ? new Date(expiresAt) : null,
            })),
          },
        },
        include: receiptInclude,
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.id, action: "INGREDIENT_RECEIPT_DRAFT_CREATED", entityType: "IngredientReceipt", entityId: receipt.id,
          metadata: { opening: receipt.opening, supplierId: receipt.supplierId, itemCount: items.length },
        },
      });
      return receiptDto(receipt);
    });
  } catch (error) {
    if (isUniqueConflict(error)) {
      const committed = await findDraft(prisma);
      if (committed) return existingDraft(committed);
    }
    throw error;
  }
}

export async function postIngredientReceipt(prisma: PrismaClient, actor: AuthUser | null | undefined, rawInput: unknown) {
  assertPermission(actor, "ingredients:manage");
  const actorId = actor.id;
  const input = parse(postIngredientReceiptSchema.safeParse(rawInput));

  function postFingerprint(receipt: ReceiptRow) {
    return fingerprint({ receiptId: input.receiptId, draftFingerprint: receipt.draftFingerprint });
  }

  function existingPost(receipt: ReceiptRow) {
    if (receipt.id !== input.receiptId || receipt.postedById !== actorId
      || receipt.fingerprint !== postFingerprint(receipt) || receipt.status !== "RECEIVED") {
      throw new AppError("CONFLICT", "รหัสคำขอนี้ถูกใช้กับการรับเข้าอื่นแล้ว");
    }
    assertDraftContent(receipt);
    return receiptDto(receipt);
  }

  const findPost = (client: Prisma.TransactionClient) => client.ingredientReceipt.findUnique({
    where: { requestId: input.requestId }, include: receiptInclude,
  });

  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await findPost(tx);
      if (existing) return existingPost(existing);

      const receipt = await lockReceipt(tx, input.receiptId);
      if (receipt.requestId === input.requestId) return existingPost(receipt);
      assertDraft(receipt);
      assertDraftContent(receipt);

      if (receipt.supplierId) {
        const [supplier] = await tx.$queryRaw<{ active: boolean }[]>`
          SELECT "active" FROM "Supplier" WHERE "id" = ${receipt.supplierId} FOR SHARE
        `;
        if (!supplier?.active) throw new AppError("CONFLICT", "ผู้จำหน่ายไม่พร้อมใช้งาน");
      }

      const ingredientIds = [...new Set(receipt.items.map((item) => item.ingredientId))];
      const balances = await lockIngredients(tx, ingredientIds);
      const byId = new Map(balances.map((row) => [row.id, row]));
      const lotData = receipt.items.map((item) => {
        const ingredient = byId.get(item.ingredientId);
        assertReceivable(ingredient, item.quantity.toFixed());
        return {
          ingredientId: item.ingredientId,
          receiptItemId: item.id,
          quantity: item.quantity,
          totalValueMinor: item.totalCostMinor,
        };
      });

      if (receipt.opening && await tx.ingredientMovement.findFirst({
        where: { ingredientId: { in: ingredientIds } },
        select: { id: true },
      })) {
        throw new AppError("CONFLICT", "ยอดเปิดต้องบันทึกก่อนรายการเคลื่อนไหวแรกของวัตถุดิบ");
      }

      for (const item of lotData) {
        const balance = byId.get(item.ingredientId)!;
        balance.quantity = balance.quantity.plus(item.quantity);
        balance.totalValueMinor += BigInt(item.totalValueMinor);
        if (balance.quantity.gt(MAX_INGREDIENT_QUANTITY) || balance.totalValueMinor > MAX_BIGINT) {
          throw new AppError("CONFLICT", `ยอดคงเหลือของวัตถุดิบ ${balance.code} เกินขีดจำกัดที่รองรับ`);
        }
      }

      const postedAt = new Date();
      await tx.ingredientReceipt.update({
        where: { id: receipt.id },
        data: {
          status: "RECEIVED", requestId: input.requestId, fingerprint: postFingerprint(receipt), postedById: actor.id, postedAt,
        },
      });

      for (const { id, quantity, totalValueMinor } of balances) {
        await tx.ingredient.update({ where: { id }, data: { quantity, totalValueMinor } });
      }
      const lots = await tx.ingredientLot.createManyAndReturn({ data: lotData });
      await tx.ingredientMovement.createMany({
        data: lots.map((lot) => ({
          ingredientId: lot.ingredientId,
          lotId: lot.id,
          quantityDelta: lot.quantity,
          valueDeltaMinor: lot.totalValueMinor,
          reason: receipt.opening ? "OPENING" : "RECEIPT",
          actorId: actor.id,
        })),
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.id, action: "INGREDIENT_RECEIPT_POSTED", entityType: "IngredientReceipt", entityId: receipt.id,
          metadata: { opening: receipt.opening, lotCount: lots.length },
        },
      });

      return receiptDto(await tx.ingredientReceipt.findUniqueOrThrow({
        where: { id: receipt.id }, include: receiptInclude,
      }));
    });
  } catch (error) {
    if (isUniqueConflict(error)) {
      const committed = await findPost(prisma);
      if (committed) return existingPost(committed);
    }
    throw error;
  }
}

export async function cancelIngredientReceipt(prisma: PrismaClient, actor: AuthUser | null | undefined, rawInput: unknown) {
  assertPermission(actor, "ingredients:manage");
  const { receiptId } = parse(ingredientReceiptIdSchema.safeParse(rawInput));
  return prisma.$transaction(async (tx) => {
    const receipt = await lockReceipt(tx, receiptId);
    if (receipt.status === "CANCELLED" && receipt.cancelledById === actor.id) return receiptDto(receipt);
    assertDraft(receipt);

    const cancelled = await tx.ingredientReceipt.update({
      where: { id: receiptId },
      data: { status: "CANCELLED", cancelledById: actor.id, cancelledAt: new Date() },
      include: receiptInclude,
    });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "INGREDIENT_RECEIPT_CANCELLED", entityType: "IngredientReceipt", entityId: receiptId },
    });
    return receiptDto(cancelled);
  });
}
