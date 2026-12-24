import { createHash } from "node:crypto";
import type { Prisma, PrismaClient, Shift } from "@/generated/prisma/client";
import { assertPermission, hasPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";
import {
  closeShiftSchema,
  openShiftSchema,
  reconciliationNoteSchema,
  recordCashMovementSchema,
  type CloseShiftInput,
  type OpenShiftInput,
  type ReconciliationNoteInput,
  type RecordCashMovementInput,
} from "./schema";

export interface CashMovementDTO {
  id: string;
  shiftId: string;
  type: "CASH_IN" | "CASH_OUT";
  amountMinor: number;
  reason: string;
  actorId: string;
  actorUsername: string;
  createdAt: string;
}

export interface ShiftSummaryDTO {
  id: string;
  cashierId: string;
  cashierNameSnapshot: string;
  status: "OPEN" | "CLOSED";
  openingCashMinor: number;
  openedAt: string;
  closedAt: string | null;
  closedById: string | null;
  countedCashMinor: number | null;
  expectedCashMinor: number;
  differenceMinor: number | null;
  closeNote: string | null;
  cashSalesMinor: number;
  cashSalesCount: number;
  confirmedCashRefundsMinor: number;
  confirmedCashRefundsCount: number;
  cashInMinor: number;
  cashOutMinor: number;
  movements: CashMovementDTO[];
}

export interface OpenShiftSnapshot {
  id: string;
  openedAt: string;
  openingCashMinor: number;
}

type DbClient = PrismaClient | Prisma.TransactionClient;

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
      "Please check the shift fields.",
      fieldErrors,
    );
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

function computeCashMovementFingerprint(input: {
  shiftId: string;
  type: string;
  amountMinor: number;
  reason: string;
}): string {
  const canonical = JSON.stringify({
    shiftId: input.shiftId,
    type: input.type,
    amountMinor: input.amountMinor,
    reason: input.reason,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

async function lockShiftForUpdate(
  tx: Prisma.TransactionClient,
  shiftId: string,
): Promise<{
  id: string;
  cashierId: string;
  status: "OPEN" | "CLOSED";
  openingCashMinor: number;
} | null> {
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      cashierId: string;
      status: "OPEN" | "CLOSED";
      openingCashMinor: number;
    }>
  >`
    SELECT "id", "cashierId", "status", "openingCashMinor"
    FROM "Shift"
    WHERE "id" = ${shiftId}
    FOR UPDATE
  `;
  return rows[0] ?? null;
}

export async function computeShiftDrawerTotals(
  txOrPrisma: DbClient,
  shiftId: string,
  openingCashMinor: number,
): Promise<{
  cashSalesMinor: number;
  cashSalesCount: number;
  confirmedCashRefundsMinor: number;
  confirmedCashRefundsCount: number;
  cashInMinor: number;
  cashOutMinor: number;
  expectedCashMinor: number;
  movements: CashMovementDTO[];
}> {
  // A transaction owns one PostgreSQL connection. Read each result before issuing the next query.
  const salesAgg = await txOrPrisma.sale.aggregate({
    where: { shiftId },
    _sum: { totalMinor: true },
    _count: { id: true },
  });
  const refundsAgg = await txOrPrisma.sale.aggregate({
    where: {
      voidedInShiftId: shiftId,
      status: "VOIDED",
      refundConfirmedAt: { not: null },
    },
    _sum: { totalMinor: true },
    _count: { id: true },
  });
  const rawMovements = await txOrPrisma.cashMovement.findMany({
    where: { shiftId },
    orderBy: { createdAt: "asc" },
    include: {
      actor: {
        select: { username: true },
      },
    },
  });

  let cashInMinor = 0;
  let cashOutMinor = 0;

  const movements: CashMovementDTO[] = rawMovements.map((m) => {
    if (m.type === "CASH_IN") {
      cashInMinor += m.amountMinor;
    } else {
      cashOutMinor += m.amountMinor;
    }
    return {
      id: m.id,
      shiftId: m.shiftId,
      type: m.type,
      amountMinor: m.amountMinor,
      reason: m.reason,
      actorId: m.actorId,
      actorUsername: m.actor.username,
      createdAt: m.createdAt.toISOString(),
    };
  });

  const cashSalesMinor = salesAgg._sum.totalMinor ?? 0;
  const cashSalesCount = salesAgg._count.id;
  const confirmedCashRefundsMinor = refundsAgg._sum.totalMinor ?? 0;
  const confirmedCashRefundsCount = refundsAgg._count.id;

  const expectedCashMinor =
    openingCashMinor +
    cashSalesMinor -
    confirmedCashRefundsMinor +
    cashInMinor -
    cashOutMinor;

  return {
    cashSalesMinor,
    cashSalesCount,
    confirmedCashRefundsMinor,
    confirmedCashRefundsCount,
    cashInMinor,
    cashOutMinor,
    expectedCashMinor,
    movements,
  };
}

async function buildShiftSummary(
  txOrPrisma: DbClient,
  shift: Shift,
): Promise<ShiftSummaryDTO> {
  const totals = await computeShiftDrawerTotals(
    txOrPrisma,
    shift.id,
    shift.openingCashMinor,
  );

  const isClosedSnapshot =
    shift.status === "CLOSED" && shift.expectedCashMinor !== null;

  return {
    id: shift.id,
    cashierId: shift.cashierId,
    cashierNameSnapshot: shift.cashierNameSnapshot,
    status: shift.status,
    openingCashMinor: shift.openingCashMinor,
    openedAt: shift.openedAt.toISOString(),
    closedAt: shift.closedAt ? shift.closedAt.toISOString() : null,
    closedById: shift.closedById,
    countedCashMinor: shift.countedCashMinor,
    expectedCashMinor: isClosedSnapshot
      ? (shift.expectedCashMinor as number)
      : totals.expectedCashMinor,
    differenceMinor: shift.differenceMinor,
    closeNote: shift.closeNote,
    cashSalesMinor: totals.cashSalesMinor,
    cashSalesCount: totals.cashSalesCount,
    confirmedCashRefundsMinor: totals.confirmedCashRefundsMinor,
    confirmedCashRefundsCount: totals.confirmedCashRefundsCount,
    cashInMinor: totals.cashInMinor,
    cashOutMinor: totals.cashOutMinor,
    movements: totals.movements,
  };
}

export async function openShift(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: OpenShiftInput,
): Promise<ShiftSummaryDTO> {
  assertPermission(actor, "shifts:manage_own");

  const input = parseOrThrow(openShiftSchema.safeParse(rawInput));

  try {
    return await prisma.$transaction(async (tx) => {
      const existingByRequest = await tx.shift.findUnique({
        where: { openRequestId: input.requestId },
      });

      if (existingByRequest) {
        if (
          existingByRequest.cashierId !== actor.id ||
          existingByRequest.openingCashMinor !== input.openingCashMinor
        ) {
          throw new AppError(
            "CONFLICT",
            "A shift request with this ID already exists with different details.",
          );
        }
        return buildShiftSummary(tx, existingByRequest);
      }

      const existingOpen = await tx.shift.findFirst({
        where: { cashierId: actor.id, status: "OPEN" },
        select: { id: true },
      });

      if (existingOpen) {
        throw new AppError("CONFLICT", "You already have an open shift.");
      }

      const created = await tx.shift.create({
        data: {
          cashierId: actor.id,
          cashierNameSnapshot: actor.username,
          status: "OPEN",
          openRequestId: input.requestId,
          openingCashMinor: input.openingCashMinor,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: "SHIFT_OPENED",
          entityType: "Shift",
          entityId: created.id,
          metadata: {
            openRequestId: input.requestId,
            openingCashMinor: input.openingCashMinor,
          },
        },
      });

      return buildShiftSummary(tx, created);
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new AppError(
        "CONFLICT",
        "You already have an open shift or duplicate request.",
      );
    }
    throw err;
  }
}

export async function recordCashMovement(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: RecordCashMovementInput,
): Promise<CashMovementDTO> {
  assertPermission(actor, "shifts:manage_own");

  const input = parseOrThrow(recordCashMovementSchema.safeParse(rawInput));

  try {
    return await prisma.$transaction(async (tx) => {
      const fingerprint = input.requestId
        ? computeCashMovementFingerprint(input)
        : null;

      if (input.requestId) {
        const existing = await tx.cashMovement.findUnique({
          where: { requestId: input.requestId },
          include: {
            actor: {
              select: { username: true },
            },
          },
        });

        if (existing) {
          if (
            existing.actorId !== actor.id ||
            existing.requestFingerprint !== fingerprint
          ) {
            throw new AppError(
              "CONFLICT",
              "This cash movement request ID was already used with different details.",
            );
          }
          return {
            id: existing.id,
            shiftId: existing.shiftId,
            type: existing.type,
            amountMinor: existing.amountMinor,
            reason: existing.reason,
            actorId: existing.actorId,
            actorUsername: existing.actor.username,
            createdAt: existing.createdAt.toISOString(),
          };
        }
      }

      const shift = await lockShiftForUpdate(tx, input.shiftId);

      if (!shift) {
        throw new AppError("NOT_FOUND", "Shift not found.");
      }

      if (actor.role !== "MANAGER" && shift.cashierId !== actor.id) {
        throw new AppError(
          "FORBIDDEN",
          "You do not have permission to record cash movements for this shift.",
        );
      }

      if (shift.status !== "OPEN") {
        throw new AppError(
          "CONFLICT",
          "Cannot add cash movement to a closed shift.",
        );
      }

      const movement = await tx.cashMovement.create({
        data: {
          shiftId: shift.id,
          requestId: input.requestId ?? null,
          requestFingerprint: fingerprint,
          type: input.type,
          amountMinor: input.amountMinor,
          reason: input.reason,
          actorId: actor.id,
        },
        include: {
          actor: {
            select: { username: true },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: "SHIFT_CASH_MOVEMENT",
          entityType: "Shift",
          entityId: shift.id,
          metadata: {
            movementId: movement.id,
            type: movement.type,
            amountMinor: movement.amountMinor,
            reason: movement.reason,
          },
        },
      });

      return {
        id: movement.id,
        shiftId: movement.shiftId,
        type: movement.type,
        amountMinor: movement.amountMinor,
        reason: movement.reason,
        actorId: movement.actorId,
        actorUsername: movement.actor.username,
        createdAt: movement.createdAt.toISOString(),
      };
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new AppError("CONFLICT", "Duplicate cash movement request.");
    }
    throw err;
  }
}

export async function closeShift(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: CloseShiftInput,
): Promise<ShiftSummaryDTO> {
  assertPermission(actor, "shifts:manage_own");

  const input = parseOrThrow(closeShiftSchema.safeParse(rawInput));

  try {
    return await prisma.$transaction(async (tx) => {
      const existingByCloseRequest = await tx.shift.findUnique({
        where: { closeRequestId: input.closeRequestId },
      });

      if (existingByCloseRequest) {
        if (
          actor.role !== "MANAGER" &&
          existingByCloseRequest.cashierId !== actor.id
        ) {
          throw new AppError(
            "FORBIDDEN",
            "You do not have permission to view this shift.",
          );
        }

        const expectedCloseNote = input.closeNote ? input.closeNote : null;
        if (
          existingByCloseRequest.id !== input.shiftId ||
          existingByCloseRequest.closedById !== actor.id ||
          existingByCloseRequest.countedCashMinor !== input.countedCashMinor ||
          (existingByCloseRequest.closeNote ?? null) !== expectedCloseNote
        ) {
          throw new AppError(
            "CONFLICT",
            "This close request ID was already used with different details.",
          );
        }

        return buildShiftSummary(tx, existingByCloseRequest);
      }

      const locked = await lockShiftForUpdate(tx, input.shiftId);

      if (!locked) {
        throw new AppError("NOT_FOUND", "Shift not found.");
      }

      if (actor.role !== "MANAGER" && locked.cashierId !== actor.id) {
        throw new AppError(
          "FORBIDDEN",
          "You do not have permission to close this shift.",
        );
      }

      if (locked.status !== "OPEN") {
        throw new AppError("CONFLICT", "This shift is already closed.");
      }

      const totals = await computeShiftDrawerTotals(
        tx,
        locked.id,
        locked.openingCashMinor,
      );
      const differenceMinor = input.countedCashMinor - totals.expectedCashMinor;
      const closedAt = new Date();
      const closeNote = input.closeNote ? input.closeNote : null;

      const updated = await tx.shift.updateMany({
        where: { id: locked.id, status: "OPEN" },
        data: {
          status: "CLOSED",
          closeRequestId: input.closeRequestId,
          closedAt,
          closedById: actor.id,
          countedCashMinor: input.countedCashMinor,
          expectedCashMinor: totals.expectedCashMinor,
          differenceMinor,
          closeNote,
        },
      });

      if (updated.count !== 1) {
        throw new AppError("CONFLICT", "This shift has already been closed.");
      }

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: "SHIFT_CLOSED",
          entityType: "Shift",
          entityId: locked.id,
          metadata: {
            closeRequestId: input.closeRequestId,
            expectedCashMinor: totals.expectedCashMinor,
            countedCashMinor: input.countedCashMinor,
            differenceMinor,
            closeNote,
          },
        },
      });

      const closedShift = await tx.shift.findUniqueOrThrow({
        where: { id: locked.id },
      });

      return buildShiftSummary(tx, closedShift);
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new AppError("CONFLICT", "Duplicate close shift request.");
    }
    throw err;
  }
}

export async function recordShiftReconciliationNote(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  rawInput: ReconciliationNoteInput,
): Promise<{ id: string; note: string }> {
  assertPermission(actor, "shifts:override");

  const input = parseOrThrow(reconciliationNoteSchema.safeParse(rawInput));

  return prisma.$transaction(async (tx) => {
    const shift = await tx.shift.findUnique({
      where: { id: input.shiftId },
      select: { id: true, status: true },
    });

    if (!shift) {
      throw new AppError("NOT_FOUND", "Shift not found.");
    }

    if (shift.status !== "CLOSED") {
      throw new AppError(
        "CONFLICT",
        "Reconciliation notes can only be added to a closed shift.",
      );
    }

    const log = await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "SHIFT_RECONCILIATION_NOTE",
        entityType: "Shift",
        entityId: shift.id,
        metadata: {
          note: input.note,
        },
      },
      select: { id: true },
    });

    return { id: log.id, note: input.note };
  });
}

export async function getCurrentOpenShift(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
): Promise<OpenShiftSnapshot | null> {
  assertPermission(actor, "shifts:manage_own");

  const openShiftRow = await prisma.shift.findFirst({
    where: { cashierId: actor.id, status: "OPEN" },
    select: {
      id: true,
      openedAt: true,
      openingCashMinor: true,
    },
  });

  if (!openShiftRow) {
    return null;
  }

  return {
    id: openShiftRow.id,
    openedAt: openShiftRow.openedAt.toISOString(),
    openingCashMinor: openShiftRow.openingCashMinor,
  };
}

export async function listShifts(
  prisma: PrismaClient,
  actor: AuthUser | null | undefined,
  opts?: { page?: number; pageSize?: number },
): Promise<{
  items: ShiftSummaryDTO[];
  activeShift: ShiftSummaryDTO | null;
  totalCount: number;
}> {
  assertPermission(actor, "shifts:manage_own");

  const rawPage = opts?.page ?? 1;
  const rawPageSize = opts?.pageSize ?? 20;
  const page = Number.isFinite(rawPage) ? Math.max(1, Math.trunc(rawPage)) : 1;
  const pageSize = Number.isFinite(rawPageSize)
    ? Math.min(50, Math.max(1, Math.trunc(rawPageSize)))
    : 20;

  const where: Prisma.ShiftWhereInput = hasPermission(actor, "shifts:view_all")
    ? {}
    : { cashierId: actor.id };

  const [totalCount, rows, activeRow] = await Promise.all([
    prisma.shift.count({ where }),
    prisma.shift.findMany({
      where,
      orderBy: { openedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.shift.findFirst({
      where: { cashierId: actor.id, status: "OPEN" },
    }),
  ]);

  const [items, activeShift] = await Promise.all([
    Promise.all(rows.map((row) => buildShiftSummary(prisma, row))),
    activeRow ? buildShiftSummary(prisma, activeRow) : Promise.resolve(null),
  ]);

  return { items, activeShift, totalCount };
}
