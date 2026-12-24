ALTER TABLE "IngredientMovement"
  ADD COLUMN "originalMovementId" TEXT,
  ADD COLUMN "correctionReason" TEXT,
  ADD CONSTRAINT "IngredientMovement_originalMovementId_fkey" FOREIGN KEY ("originalMovementId")
    REFERENCES "IngredientMovement"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "valid_issue_return" CHECK (
    ("originalMovementId" IS NULL AND "correctionReason" IS NULL)
    OR ("originalMovementId" IS NOT NULL AND "originalMovementId" <> id
        AND "batchItemId" IS NOT NULL AND "quantityDelta" > 0
        AND "correctionReason" IS NOT NULL AND length(trim("correctionReason")) > 0)
  );
CREATE INDEX "IngredientMovement_originalMovementId_idx" ON "IngredientMovement"("originalMovementId");
