import type { PrismaClient } from "@/generated/prisma/client";
import { DEFAULT_CURRENCY, DEFAULT_TIMEZONE } from "@/lib/currency";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import {
  updateStoreSettingsSchema,
  type UpdateStoreSettingsInput,
} from "./schema";

export interface StoreSettingsDTO {
  id: string;
  storeName: string;
  branchName: string;
  address: string;
  contact: string;
  currency: string;
  timezone: string;
  receiptFooter: string;
  currencyLocked: boolean;
  updatedAt: string;
}

export async function getStoreSettings(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
): Promise<StoreSettingsDTO> {
  assertPermission(actor, "settings:manage");

  const [existing, saleCount] = await Promise.all([
    prisma.storeSettings.findUnique({ where: { id: "default" } }),
    prisma.sale.count(),
  ]);

  if (!existing) {
    const created = await prisma.storeSettings.create({
      data: {
        id: "default",
        storeName: "Marvelle Cake",
        address: "",
        contact: "",
        currency: DEFAULT_CURRENCY,
        timezone: DEFAULT_TIMEZONE,
        receiptFooter: "Thank you for shopping at Marvelle Cake",
      },
    });
    return {
      ...created,
      currencyLocked: saleCount > 0,
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  return {
    ...existing,
    currencyLocked: saleCount > 0,
    updatedAt: existing.updatedAt.toISOString(),
  };
}

export async function updateStoreSettings(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: UpdateStoreSettingsInput,
): Promise<StoreSettingsDTO> {
  assertPermission(actor, "settings:manage");

  const parsed = updateStoreSettingsSchema.safeParse(rawInput);
  if (!parsed.success) {
    const raw = parsed.error.flatten().fieldErrors;
    const fieldErrors: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (v && v.length > 0) fieldErrors[k] = v;
    }
    throw new AppError(
      "VALIDATION_ERROR",
      "Please check the store settings fields.",
      fieldErrors,
    );
  }

  const input = parsed.data;

  return prisma.$transaction(async (tx) => {
    const existing = await tx.storeSettings.findUnique({
      where: { id: "default" },
    });
    const saleCount = await tx.sale.count();
    const currencyLocked = saleCount > 0;

    const currentCurrency = existing?.currency ?? DEFAULT_CURRENCY;
    if (currencyLocked && input.currency !== currentCurrency) {
      throw new AppError(
        "CONFLICT",
        `Currency is locked to ${currentCurrency} once sales have been recorded.`,
      );
    }

    const updated = await tx.storeSettings.upsert({
      where: { id: "default" },
      update: {
        storeName: input.storeName,
        ...(input.branchName !== undefined ? { branchName: input.branchName } : {}),
        address: input.address,
        contact: input.contact,
        receiptFooter: input.receiptFooter,
        timezone: input.timezone,
        currency: currencyLocked ? currentCurrency : input.currency,
      },
      create: {
        id: "default",
        storeName: input.storeName,
        branchName: input.branchName ?? "",
        address: input.address,
        contact: input.contact,
        receiptFooter: input.receiptFooter,
        timezone: input.timezone,
        currency: input.currency,
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "STORE_SETTINGS_UPDATED",
        entityType: "StoreSettings",
        entityId: "default",
        metadata: {
          storeName: updated.storeName,
          branchName: updated.branchName,
          timezone: updated.timezone,
          currency: updated.currency,
        },
      },
    });

    return {
      ...updated,
      currencyLocked,
      updatedAt: updated.updatedAt.toISOString(),
    };
  });
}
