import type { PrismaClient, UserRole } from "@/generated/prisma/client";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import {
  createUserSchema,
  resetUserPasswordSchema,
  setUserActiveSchema,
  type CreateUserInput,
  type ResetUserPasswordInput,
  type SetUserActiveInput,
} from "./schema";

export interface UserDTO {
  id: string;
  username: string;
  role: UserRole;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const USER_DTO_SELECT = {
  id: true,
  username: true,
  role: true,
  active: true,
  createdAt: true,
  updatedAt: true,
} as const;

function parseOrThrow<T>(
  parsed: { success: true; data: T } | { success: false; error: { flatten: () => { fieldErrors: Record<string, string[] | undefined> } } },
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
      "Please check the submitted fields.",
      fieldErrors,
    );
  }
  return parsed.data;
}

export async function listUsers(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
): Promise<UserDTO[]> {
  assertPermission(actor, "users:manage");

  return prisma.user.findMany({
    select: USER_DTO_SELECT,
    orderBy: [{ role: "asc" }, { username: "asc" }],
  });
}

export async function createUser(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: CreateUserInput,
): Promise<UserDTO> {
  assertPermission(actor, "users:manage");

  const input = parseOrThrow(createUserSchema.safeParse(rawInput));
  const passwordHash = await hashPassword(input.password);

  try {
    return await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          username: input.username,
          passwordHash,
          role: input.role,
          active: true,
        },
        select: USER_DTO_SELECT,
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: "USER_CREATED",
          entityType: "User",
          entityId: created.id,
          metadata: {
            username: created.username,
            role: created.role,
          },
        },
      });

      return created;
    });
  } catch (err) {
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      throw new AppError("CONFLICT", "Username is already taken.", {
        username: ["Username is already taken."],
      });
    }
    throw err;
  }
}

export async function setUserActive(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: SetUserActiveInput,
): Promise<UserDTO> {
  assertPermission(actor, "users:manage");

  const input = parseOrThrow(setUserActiveSchema.safeParse(rawInput));

  return prisma.$transaction(
    async (tx) => {
      const target = await tx.user.findUnique({
        where: { id: input.userId },
        select: USER_DTO_SELECT,
      });

      if (!target) {
        throw new AppError("NOT_FOUND", "User not found.");
      }

      if (!input.active && target.role === "MANAGER" && target.active) {
        const activeManagerCount = await tx.user.count({
          where: {
            role: "MANAGER",
            active: true,
          },
        });

        if (activeManagerCount <= 1) {
          throw new AppError(
            "CONFLICT",
            "Cannot deactivate the last active manager account.",
          );
        }
      }

      const updated = await tx.user.update({
        where: { id: target.id },
        data: { active: input.active },
        select: USER_DTO_SELECT,
      });

      if (!input.active) {
        await tx.session.updateMany({
          where: {
            userId: target.id,
            revokedAt: null,
          },
          data: {
            revokedAt: new Date(),
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: input.active ? "USER_ACTIVATED" : "USER_DEACTIVATED",
          entityType: "User",
          entityId: updated.id,
          metadata: {
            username: updated.username,
            active: updated.active,
          },
        },
      });

      return updated;
    },
    { isolationLevel: "Serializable" },
  );
}

export async function resetUserPassword(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: ResetUserPasswordInput,
): Promise<{ id: string; username: string }> {
  assertPermission(actor, "users:manage");

  const input = parseOrThrow(resetUserPasswordSchema.safeParse(rawInput));
  const passwordHash = await hashPassword(input.newPassword);

  return prisma.$transaction(async (tx) => {
    const target = await tx.user.findUnique({
      where: { id: input.userId },
      select: { id: true, username: true },
    });

    if (!target) {
      throw new AppError("NOT_FOUND", "User not found.");
    }

    await tx.user.update({
      where: { id: target.id },
      data: { passwordHash },
    });

    await tx.session.updateMany({
      where: {
        userId: target.id,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "USER_PASSWORD_RESET",
        entityType: "User",
        entityId: target.id,
        metadata: {
          username: target.username,
        },
      },
    });

    return target;
  });
}
