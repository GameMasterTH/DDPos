-- Additive idempotency columns on CashMovement (nullable for backward compatibility with existing rows)
ALTER TABLE "CashMovement"
  ADD COLUMN "requestId" TEXT,
  ADD COLUMN "requestFingerprint" TEXT;

CREATE UNIQUE INDEX "CashMovement_requestId_key" ON "CashMovement"("requestId");
