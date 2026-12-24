import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import { depositValue, withdrawValue } from "@/modules/costing/valuation";
import { availableStock, lockPhysicalProducts } from "./locks";

const MAX_TX_RETRIES = 3;
const MAX_INT32 = 2_147_483_647;

export interface ConversionRuleDTO {
  id: string;
  sourceProductId: string;
  sourceSku: string;
  sourceName: string;
  sourceUnitName: string;
  targetProductId: string;
  targetSku: string;
  targetName: string;
  targetUnitName: string;
  outputQtyPerSource: number;
  version: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StockConversionDTO {
  id: string;
  requestId: string;
  ruleId: string;
  ruleVersion: number;
  sourceProductId: string;
  sourceSku: string;
  sourceName: string;
  targetProductId: string;
  targetSku: string;
  targetName: string;
  sourceQty: number;
  targetQty: number;
  reason: string;
  actorId: string;
  actorUsername: string;
  createdAt: string;
}

interface RuleSnapshot {
  sourceSku: string;
  sourceName: string;
  sourceUnitName: string;
  targetSku: string;
  targetName: string;
  targetUnitName: string;
  outputQtyPerSource: number;
  ruleVersion: number;
}

export const createConversionRuleSchema = z
  .object({
    sourceProductId: z.string().trim().min(1, "Source product is required"),
    targetProductId: z.string().trim().min(1, "Target product is required"),
    outputQtyPerSource: z
      .number()
      .int("Output quantity must be a whole number")
      .positive("Output quantity must be greater than zero")
      .max(100_000, "Output quantity exceeds supported limit"),
  })
  .refine((data) => data.sourceProductId !== data.targetProductId, {
    message: "Source and target products must be different.",
    path: ["targetProductId"],
  });

export const setConversionRuleActiveSchema = z.object({
  id: z.string().trim().min(1, "Rule ID is required"),
  active: z.boolean(),
});

export const executeStockConversionSchema = z.object({
  requestId: z
    .string()
    .trim()
    .min(8, "Request ID must be at least 8 characters")
    .max(128, "Request ID must be at most 128 characters"),
  ruleId: z.string().trim().min(1, "Conversion rule is required"),
  sourceQty: z
    .number()
    .int("Source quantity must be a whole number")
    .positive("Source quantity must be greater than zero")
    .max(100_000, "Source quantity exceeds supported limit"),
  reason: z
    .string()
    .trim()
    .min(2, "Reason must be at least 2 characters")
    .max(200, "Reason must be at most 200 characters"),
});

export type CreateConversionRuleInput = z.input<typeof createConversionRuleSchema>;
export type SetConversionRuleActiveInput = z.input<
  typeof setConversionRuleActiveSchema
>;
export type ExecuteStockConversionInput = z.input<
  typeof executeStockConversionSchema
>;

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

function computeConversionFingerprint(input: {
  ruleId: string;
  sourceQty: number;
  reason: string;
}): string {
  const canonical = JSON.stringify({
    ruleId: input.ruleId,
    sourceQty: input.sourceQty,
    reason: input.reason,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function isRetryableTxError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: string }).code;
  if (code === "P2034" || code === "40001" || code === "40P01") {
    return true;
  }
  const message =
    err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    message.includes("deadlock detected") ||
    message.includes("could not serialize access")
  );
}

function isRequestIdUniqueConflict(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: string }).code;
  if (code !== "P2002") return false;
  const meta = (err as { meta?: { target?: unknown } }).meta;
  const target = Array.isArray(meta?.target)
    ? meta.target.join(",")
    : String(meta?.target ?? "");
  return target.includes("requestId") || String(err).includes("requestId");
}

const RULE_SELECT = {
  id: true,
  sourceProductId: true,
  targetProductId: true,
  outputQtyPerSource: true,
  version: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  sourceProduct: {
    select: { sku: true, name: true, unitName: true, isBundle: true },
  },
  targetProduct: {
    select: { sku: true, name: true, unitName: true, isBundle: true },
  },
} as const;

function mapRuleToDTO(row: {
  id: string;
  sourceProductId: string;
  targetProductId: string;
  outputQtyPerSource: number;
  version: number;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
  sourceProduct: { sku: string; name: string; unitName: string };
  targetProduct: { sku: string; name: string; unitName: string };
}): ConversionRuleDTO {
  return {
    id: row.id,
    sourceProductId: row.sourceProductId,
    sourceSku: row.sourceProduct.sku,
    sourceName: row.sourceProduct.name,
    sourceUnitName: row.sourceProduct.unitName,
    targetProductId: row.targetProductId,
    targetSku: row.targetProduct.sku,
    targetName: row.targetProduct.name,
    targetUnitName: row.targetProduct.unitName,
    outputQtyPerSource: row.outputQtyPerSource,
    version: row.version,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const CONVERSION_SELECT = {
  id: true,
  requestId: true,
  requestFingerprint: true,
  ruleId: true,
  ruleVersion: true,
  sourceProductId: true,
  targetProductId: true,
  sourceQty: true,
  targetQty: true,
  ruleSnapshot: true,
  reason: true,
  actorId: true,
  createdAt: true,
  sourceProduct: { select: { sku: true, name: true } },
  targetProduct: { select: { sku: true, name: true } },
  actor: { select: { username: true } },
} as const;

const TRANSACTION_CONVERSION_SELECT = { ...CONVERSION_SELECT, actor: false } as const;

async function conversionWithActor(
  tx: Prisma.TransactionClient,
  row: Prisma.StockConversionGetPayload<{ select: typeof TRANSACTION_CONVERSION_SELECT }>,
) {
  const actor = await tx.user.findUniqueOrThrow({ where: { id: row.actorId }, select: { username: true } });
  return mapConversionToDTO({ ...row, actor });
}

function mapConversionToDTO(row: {
  id: string;
  requestId: string;
  ruleId: string;
  ruleVersion: number;
  sourceProductId: string;
  targetProductId: string;
  sourceQty: number;
  targetQty: number;
  ruleSnapshot: unknown;
  reason: string;
  actorId: string;
  createdAt: Date;
  sourceProduct: { sku: string; name: string };
  targetProduct: { sku: string; name: string };
  actor: { username: string };
}): StockConversionDTO {
  const snap =
    row.ruleSnapshot && typeof row.ruleSnapshot === "object"
      ? (row.ruleSnapshot as Partial<RuleSnapshot>)
      : {};

  return {
    id: row.id,
    requestId: row.requestId,
    ruleId: row.ruleId,
    ruleVersion: row.ruleVersion,
    sourceProductId: row.sourceProductId,
    sourceSku:
      typeof snap.sourceSku === "string" ? snap.sourceSku : row.sourceProduct.sku,
    sourceName:
      typeof snap.sourceName === "string" ? snap.sourceName : row.sourceProduct.name,
    targetProductId: row.targetProductId,
    targetSku:
      typeof snap.targetSku === "string" ? snap.targetSku : row.targetProduct.sku,
    targetName:
      typeof snap.targetName === "string" ? snap.targetName : row.targetProduct.name,
    sourceQty: row.sourceQty,
    targetQty: row.targetQty,
    reason: row.reason,
    actorId: row.actorId,
    actorUsername: row.actor.username,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function createConversionRule(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: CreateConversionRuleInput,
): Promise<ConversionRuleDTO> {
  assertPermission(actor, "inventory:adjust");

  const input = parseOrThrow(
    createConversionRuleSchema.safeParse(rawInput),
    "Please check the conversion rule fields.",
  );

  return prisma.$transaction(async (tx) => {
    const [source, target] = await Promise.all([
      tx.product.findUnique({
        where: { id: input.sourceProductId },
        select: { id: true, sku: true, name: true, unitName: true, isBundle: true },
      }),
      tx.product.findUnique({
        where: { id: input.targetProductId },
        select: { id: true, sku: true, name: true, unitName: true, isBundle: true },
      }),
    ]);

    if (!source) {
      throw new AppError("NOT_FOUND", "Source product not found.");
    }
    if (!target) {
      throw new AppError("NOT_FOUND", "Target product not found.");
    }
    if (source.isBundle || target.isBundle) {
      throw new AppError(
        "CONFLICT",
        "Cannot configure stock conversion rules on virtual bundle SKUs.",
      );
    }

    const created = await tx.conversionRule.create({
      data: {
        sourceProductId: source.id,
        targetProductId: target.id,
        outputQtyPerSource: input.outputQtyPerSource,
        version: 1,
        active: true,
      },
      select: RULE_SELECT,
    });

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "CONVERSION_RULE_CREATED",
        entityType: "ConversionRule",
        entityId: created.id,
        metadata: {
          sourceProductId: source.id,
          sourceSku: source.sku,
          targetProductId: target.id,
          targetSku: target.sku,
          outputQtyPerSource: input.outputQtyPerSource,
          version: created.version,
        },
      },
    });

    return mapRuleToDTO(created);
  });
}

export async function setConversionRuleActive(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: SetConversionRuleActiveInput,
): Promise<ConversionRuleDTO> {
  assertPermission(actor, "inventory:adjust");

  const input = parseOrThrow(
    setConversionRuleActiveSchema.safeParse(rawInput),
    "Invalid conversion rule update.",
  );

  return prisma.$transaction(async (tx) => {
    const existing = await tx.conversionRule.findUnique({
      where: { id: input.id },
      select: { id: true },
    });

    if (!existing) {
      throw new AppError("NOT_FOUND", "Conversion rule not found.");
    }

    const updated = await tx.conversionRule.update({
      where: { id: input.id },
      data: { active: input.active },
      select: RULE_SELECT,
    });

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: input.active
          ? "CONVERSION_RULE_ACTIVATED"
          : "CONVERSION_RULE_DEACTIVATED",
        entityType: "ConversionRule",
        entityId: updated.id,
        metadata: {
          active: updated.active,
          version: updated.version,
        },
      },
    });

    return mapRuleToDTO(updated);
  });
}

export async function listConversionRules(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
): Promise<ConversionRuleDTO[]> {
  assertPermission(actor, "inventory:adjust");

  const rows = await prisma.conversionRule.findMany({
    select: RULE_SELECT,
    orderBy: [{ createdAt: "desc" }],
  });

  return rows.map(mapRuleToDTO);
}

export async function listStockConversions(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  limit = 30,
): Promise<StockConversionDTO[]> {
  assertPermission(actor, "inventory:adjust");

  const clampedLimit = Math.min(100, Math.max(1, Math.trunc(limit) || 30));

  const rows = await prisma.stockConversion.findMany({
    select: CONVERSION_SELECT,
    orderBy: [{ createdAt: "desc" }],
    take: clampedLimit,
  });

  return rows.map(mapConversionToDTO);
}

export async function executeStockConversion(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: ExecuteStockConversionInput,
): Promise<StockConversionDTO> {
  assertPermission(actor, "inventory:adjust");

  const input = parseOrThrow(
    executeStockConversionSchema.safeParse(rawInput),
    "Please check the stock conversion fields.",
  );

  const fingerprint = computeConversionFingerprint({
    ruleId: input.ruleId,
    sourceQty: input.sourceQty,
    reason: input.reason,
  });

  for (let attempt = 1; attempt <= MAX_TX_RETRIES; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${"conversion:" + input.requestId}, 0))`;
        const existing = await tx.stockConversion.findUnique({
          where: { requestId: input.requestId },
          select: TRANSACTION_CONVERSION_SELECT,
        });

        if (existing) {
          if (existing.requestFingerprint !== fingerprint) {
            throw new AppError(
              "CONFLICT",
              "This request ID was already used for a different stock conversion.",
            );
          }
          return conversionWithActor(tx, existing);
        }

        await tx.$queryRaw`SELECT id FROM "ConversionRule" WHERE id = ${input.ruleId} FOR SHARE`;
        const rule = await tx.conversionRule.findUnique({
          where: { id: input.ruleId },
          select: RULE_SELECT,
        });

        if (!rule) {
          throw new AppError("NOT_FOUND", "Conversion rule not found.");
        }

        if (!rule.active) {
          throw new AppError("CONFLICT", "This conversion rule is inactive.");
        }

        const products = await lockPhysicalProducts(tx, [rule.sourceProductId, rule.targetProductId]);
        if (((await availableStock(tx, products)).get(rule.sourceProductId) ?? 0) < input.sourceQty) {
          throw new AppError("OUT_OF_STOCK", "Insufficient available stock for conversion.");
        }

        const targetQty = input.sourceQty * rule.outputQtyPerSource;
        if (
          !Number.isSafeInteger(targetQty) ||
          targetQty <= 0 ||
          targetQty > MAX_INT32
        ) {
          throw new AppError(
            "VALIDATION_ERROR",
            "Resulting target quantity exceeds supported limit.",
          );
        }

        const transferred = await withdrawValue(tx, rule.sourceProductId, input.sourceQty);
        const received = await depositValue(tx, rule.targetProductId, transferred);
        if (received !== transferred) throw new AppError("CONFLICT", "ต้นทุนสินค้าทั้งสองฝั่งไม่พร้อมใช้งาน");
        const guarded = await tx.product.updateMany({
          where: { id: rule.sourceProductId, stockQty: { gte: input.sourceQty } },
          data: { stockQty: { decrement: input.sourceQty } },
        });
        if (guarded.count !== 1) {
          throw new AppError("OUT_OF_STOCK", "Insufficient source stock for conversion.");
        }
        await tx.product.update({
          where: { id: rule.targetProductId },
          data: { stockQty: { increment: targetQty } },
        });

        const postedAt = new Date();
        await tx.inventoryMovement.createMany({
          data: [
            {
              productId: rule.sourceProductId,
              delta: -input.sourceQty,
              createdAt: postedAt,
              valueDeltaMinor: transferred === null ? null : -transferred,
              reason: `CONVERSION_OUT: ${input.reason}`,
              actorId: actor.id,
            },
            {
              productId: rule.targetProductId,
              delta: targetQty,
              createdAt: postedAt,
              valueDeltaMinor: received,
              reason: `CONVERSION_IN: ${input.reason}`,
              actorId: actor.id,
            },
          ],
        });

        const ruleSnapshot: RuleSnapshot = {
          sourceSku: rule.sourceProduct.sku,
          sourceName: rule.sourceProduct.name,
          sourceUnitName: rule.sourceProduct.unitName,
          targetSku: rule.targetProduct.sku,
          targetName: rule.targetProduct.name,
          targetUnitName: rule.targetProduct.unitName,
          outputQtyPerSource: rule.outputQtyPerSource,
          ruleVersion: rule.version,
        };

        const created = await tx.stockConversion.create({
          data: {
            requestId: input.requestId,
            requestFingerprint: fingerprint,
            ruleId: rule.id,
            ruleVersion: rule.version,
            sourceProductId: rule.sourceProductId,
            targetProductId: rule.targetProductId,
            sourceQty: input.sourceQty,
            targetQty,
            ruleSnapshot: { ...ruleSnapshot },
            reason: input.reason,
            actorId: actor.id,
          },
          select: TRANSACTION_CONVERSION_SELECT,
        });

        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: "STOCK_CONVERTED",
            entityType: "StockConversion",
            entityId: created.id,
            metadata: {
              requestId: input.requestId,
              ruleId: rule.id,
              ruleVersion: rule.version,
              sourceProductId: rule.sourceProductId,
              targetProductId: rule.targetProductId,
              sourceQty: input.sourceQty,
              targetQty,
              reason: input.reason,
            },
          },
        });

        return conversionWithActor(tx, created);
      });
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }

      if (isRequestIdUniqueConflict(err)) {
        const existing = await prisma.stockConversion.findUnique({
          where: { requestId: input.requestId },
          select: CONVERSION_SELECT,
        });
        if (existing) {
          if (existing.requestFingerprint !== fingerprint) {
            throw new AppError(
              "CONFLICT",
              "This request ID was already used for a different stock conversion.",
            );
          }
          return mapConversionToDTO(existing);
        }
      }

      if (isRetryableTxError(err) && attempt < MAX_TX_RETRIES) {
        continue;
      }

      throw err;
    }
  }

  throw new AppError(
    "INTERNAL_ERROR",
    "Could not complete stock conversion due to high contention. Please retry.",
  );
}
