-- CreateEnum
CREATE TYPE "ShiftStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "CashMovementType" AS ENUM ('CASH_IN', 'CASH_OUT');

-- CreateTable
CREATE TABLE "Shift" (
    "id" TEXT NOT NULL,
    "cashierId" TEXT NOT NULL,
    "cashierNameSnapshot" TEXT NOT NULL,
    "status" "ShiftStatus" NOT NULL DEFAULT 'OPEN',
    "openRequestId" TEXT NOT NULL,
    "closeRequestId" TEXT,
    "openingCashMinor" INTEGER NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "countedCashMinor" INTEGER,
    "expectedCashMinor" INTEGER,
    "differenceMinor" INTEGER,
    "closeNote" TEXT,

    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashMovement" (
    "id" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "type" "CashMovementType" NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashMovement_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Sale"
  ADD COLUMN "shiftId" TEXT,
  ADD COLUMN "voidedInShiftId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Shift_openRequestId_key" ON "Shift"("openRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "Shift_closeRequestId_key" ON "Shift"("closeRequestId");

-- CreateIndex
CREATE INDEX "Shift_cashierId_status_idx" ON "Shift"("cashierId", "status");

-- CreateIndex
CREATE INDEX "Shift_openedAt_idx" ON "Shift"("openedAt");

-- Partial unique index: at most one OPEN shift per cashier
CREATE UNIQUE INDEX "Shift_cashierId_open_key" ON "Shift"("cashierId") WHERE "status" = 'OPEN';

-- CreateIndex
CREATE INDEX "CashMovement_shiftId_createdAt_idx" ON "CashMovement"("shiftId", "createdAt");

-- CreateIndex
CREATE INDEX "Sale_shiftId_idx" ON "Sale"("shiftId");

-- CreateIndex
CREATE INDEX "Sale_voidedInShiftId_idx" ON "Sale"("voidedInShiftId");

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_cashierId_fkey" FOREIGN KEY ("cashierId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_voidedInShiftId_fkey" FOREIGN KEY ("voidedInShiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Domain CHECK constraints (PostgreSQL invariants)
ALTER TABLE "Shift"
  ADD CONSTRAINT "Shift_openingCashMinor_non_negative" CHECK ("openingCashMinor" >= 0),
  ADD CONSTRAINT "Shift_closed_consistency" CHECK (
    ("status" = 'OPEN'
      AND "closedAt" IS NULL
      AND "closedById" IS NULL
      AND "countedCashMinor" IS NULL
      AND "expectedCashMinor" IS NULL
      AND "differenceMinor" IS NULL)
    OR
    ("status" = 'CLOSED'
      AND "closedAt" IS NOT NULL
      AND "closedById" IS NOT NULL
      AND "countedCashMinor" IS NOT NULL
      AND "countedCashMinor" >= 0
      AND "expectedCashMinor" IS NOT NULL
      AND "differenceMinor" IS NOT NULL
      AND "differenceMinor" = "countedCashMinor" - "expectedCashMinor")
  );

ALTER TABLE "CashMovement"
  ADD CONSTRAINT "CashMovement_amountMinor_positive" CHECK ("amountMinor" > 0);
