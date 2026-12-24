-- CreateEnum
CREATE TYPE "ProductionStatus" AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED');

-- AlterTable
ALTER TABLE "InventoryMovement" ADD COLUMN     "batchId" TEXT,
ADD COLUMN     "valueDeltaMinor" BIGINT;

-- AlterTable
ALTER TABLE "SaleItem" ADD COLUMN     "cogsMinor" BIGINT,
ADD COLUMN     "componentCosts" JSONB;

-- AlterTable
ALTER TABLE "IngredientMovement" ADD COLUMN     "batchItemId" TEXT;

-- CreateTable
CREATE TABLE "ProductionBatch" (
    "id" TEXT NOT NULL,
    "recipeId" TEXT NOT NULL,
    "recipeSnapshot" JSONB NOT NULL,
    "status" "ProductionStatus" NOT NULL DEFAULT 'PLANNED',
    "plannedYield" INTEGER NOT NULL,
    "actualYield" INTEGER,
    "waste" INTEGER,
    "totalCostMinor" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ProductionBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionBatchItem" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "plannedQuantity" DECIMAL(18,3) NOT NULL,
    "consumedQuantity" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "costMinor" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "ProductionBatchItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionOperation" (
    "requestId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "resultStatus" "ProductionStatus" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductionOperation_pkey" PRIMARY KEY ("requestId")
);

-- CreateTable
CREATE TABLE "ValuationActivation" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "effectiveAt" TIMESTAMPTZ(3) NOT NULL,
    "businessDate" DATE NOT NULL,
    "basis" TEXT NOT NULL,
    "method" TEXT NOT NULL,

    CONSTRAINT "ValuationActivation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductValuation" (
    "productId" TEXT NOT NULL,
    "activationId" TEXT NOT NULL,
    "openingQty" INTEGER NOT NULL,
    "openingValueMinor" BIGINT NOT NULL,
    "totalValueMinor" BIGINT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductValuation_pkey" PRIMARY KEY ("productId")
);

-- CreateIndex
CREATE INDEX "ProductionBatch_status_createdAt_idx" ON "ProductionBatch"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ProductionBatch_recipeId_idx" ON "ProductionBatch"("recipeId");

-- CreateIndex
CREATE INDEX "ProductionBatchItem_ingredientId_idx" ON "ProductionBatchItem"("ingredientId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductionBatchItem_id_ingredientId_key" ON "ProductionBatchItem"("id", "ingredientId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductionBatchItem_batchId_ingredientId_key" ON "ProductionBatchItem"("batchId", "ingredientId");

-- CreateIndex
CREATE INDEX "ProductionOperation_batchId_createdAt_idx" ON "ProductionOperation"("batchId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ValuationActivation_requestId_key" ON "ValuationActivation"("requestId");

-- CreateIndex
CREATE INDEX "ProductValuation_activationId_idx" ON "ProductValuation"("activationId");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryMovement_batchId_key" ON "InventoryMovement"("batchId");

-- CreateIndex
CREATE INDEX "IngredientMovement_batchItemId_idx" ON "IngredientMovement"("batchItemId");

-- AddForeignKey
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ProductionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngredientMovement" ADD CONSTRAINT "IngredientMovement_batchItemId_ingredientId_fkey" FOREIGN KEY ("batchItemId", "ingredientId") REFERENCES "ProductionBatchItem"("id", "ingredientId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionBatch" ADD CONSTRAINT "ProductionBatch_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionBatchItem" ADD CONSTRAINT "ProductionBatchItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ProductionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionBatchItem" ADD CONSTRAINT "ProductionBatchItem_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionOperation" ADD CONSTRAINT "ProductionOperation_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionOperation" ADD CONSTRAINT "ProductionOperation_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ProductionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValuationActivation" ADD CONSTRAINT "ValuationActivation_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductValuation" ADD CONSTRAINT "ProductValuation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductValuation" ADD CONSTRAINT "ProductValuation_activationId_fkey" FOREIGN KEY ("activationId") REFERENCES "ValuationActivation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Legacy sale and movement costs intentionally remain NULL.
ALTER TABLE "SaleItem" ADD CONSTRAINT "sale_cost_nonnegative" CHECK ("cogsMinor" >= 0);
ALTER TABLE "InventoryMovement" ADD CONSTRAINT "production_output_positive"
  CHECK ("batchId" IS NULL OR (delta > 0 AND "saleId" IS NULL AND "valueDeltaMinor" IS NOT NULL AND "valueDeltaMinor" >= 0));
ALTER TABLE "ProductionBatch" ADD CONSTRAINT "production_batch_state" CHECK (
  "plannedYield" > 0 AND coalesce("actualYield", 0) >= 0 AND coalesce(waste, 0) >= 0
  AND ("totalCostMinor" IS NULL OR "totalCostMinor" >= 0)
  AND (status <> 'PLANNED') = ("totalCostMinor" IS NOT NULL)
  AND (status <> 'PLANNED') = ("startedAt" IS NOT NULL)
  AND (status = 'COMPLETED') = ("completedAt" IS NOT NULL)
  AND (status = 'COMPLETED') = ("actualYield" IS NOT NULL)
  AND (status = 'COMPLETED') = (waste IS NOT NULL)
);
ALTER TABLE "ProductionBatchItem" ADD CONSTRAINT "production_item_amounts" CHECK (
  "plannedQuantity" > 0 AND "consumedQuantity" >= 0 AND "costMinor" >= 0
  AND ("consumedQuantity" > 0 OR "costMinor" = 0)
);
ALTER TABLE "ProductValuation" ADD CONSTRAINT "valuation_balance" CHECK (
  "openingQty" >= 0 AND "openingValueMinor" >= 0 AND "totalValueMinor" >= 0
  AND ("openingQty" > 0 OR "openingValueMinor" = 0)
);
