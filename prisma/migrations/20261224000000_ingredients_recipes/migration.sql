-- CreateEnum
CREATE TYPE "IngredientUnit" AS ENUM ('G', 'ML', 'PCS');

-- CreateTable
CREATE TABLE "Ingredient" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "baseUnit" "IngredientUnit" NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "totalValueMinor" BIGINT NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lowStockThreshold" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Ingredient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IngredientReceipt" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT,
    "status" "StockReceiptStatus" NOT NULL DEFAULT 'DRAFT',
    "opening" BOOLEAN NOT NULL DEFAULT false,
    "draftRequestId" TEXT NOT NULL,
    "draftFingerprint" TEXT NOT NULL,
    "requestId" TEXT,
    "fingerprint" TEXT,
    "postedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "postedById" TEXT,
    "cancelledById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IngredientReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IngredientReceiptItem" (
    "id" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "totalCostMinor" INTEGER NOT NULL,
    "supplierLot" TEXT,
    "expiresAt" DATE,

    CONSTRAINT "IngredientReceiptItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IngredientLot" (
    "id" TEXT NOT NULL,
    "receiptItemId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "totalValueMinor" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IngredientLot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IngredientMovement" (
    "id" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "quantityDelta" DECIMAL(18,3) NOT NULL,
    "valueDeltaMinor" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IngredientMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Recipe" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "expectedYield" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Recipe_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecipeItem" (
    "id" TEXT NOT NULL,
    "recipeId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,

    CONSTRAINT "RecipeItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Ingredient_code_key" ON "Ingredient"("code");

-- CreateIndex
CREATE UNIQUE INDEX "IngredientReceipt_draftRequestId_key" ON "IngredientReceipt"("draftRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "IngredientReceipt_requestId_key" ON "IngredientReceipt"("requestId");

-- CreateIndex
CREATE INDEX "IngredientReceipt_supplierId_createdAt_idx" ON "IngredientReceipt"("supplierId", "createdAt");

-- CreateIndex
CREATE INDEX "IngredientReceipt_status_createdAt_idx" ON "IngredientReceipt"("status", "createdAt");

-- CreateIndex
CREATE INDEX "IngredientReceiptItem_receiptId_idx" ON "IngredientReceiptItem"("receiptId");

-- CreateIndex
CREATE INDEX "IngredientReceiptItem_ingredientId_idx" ON "IngredientReceiptItem"("ingredientId");

-- CreateIndex
CREATE UNIQUE INDEX "IngredientReceiptItem_id_ingredientId_key" ON "IngredientReceiptItem"("id", "ingredientId");

-- CreateIndex
CREATE UNIQUE INDEX "IngredientLot_receiptItemId_key" ON "IngredientLot"("receiptItemId");

-- CreateIndex
CREATE INDEX "IngredientLot_ingredientId_createdAt_idx" ON "IngredientLot"("ingredientId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "IngredientLot_id_ingredientId_key" ON "IngredientLot"("id", "ingredientId");

-- CreateIndex
CREATE UNIQUE INDEX "IngredientLot_receiptItemId_ingredientId_key" ON "IngredientLot"("receiptItemId", "ingredientId");

-- CreateIndex
CREATE INDEX "IngredientMovement_ingredientId_createdAt_idx" ON "IngredientMovement"("ingredientId", "createdAt");

-- CreateIndex
CREATE INDEX "IngredientMovement_lotId_createdAt_idx" ON "IngredientMovement"("lotId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Recipe_productId_version_key" ON "Recipe"("productId", "version");

-- CreateIndex
CREATE INDEX "RecipeItem_ingredientId_idx" ON "RecipeItem"("ingredientId");

-- CreateIndex
CREATE UNIQUE INDEX "RecipeItem_recipeId_ingredientId_key" ON "RecipeItem"("recipeId", "ingredientId");

-- AddForeignKey
ALTER TABLE "IngredientReceipt" ADD CONSTRAINT "IngredientReceipt_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngredientReceipt" ADD CONSTRAINT "IngredientReceipt_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngredientReceipt" ADD CONSTRAINT "IngredientReceipt_postedById_fkey" FOREIGN KEY ("postedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngredientReceipt" ADD CONSTRAINT "IngredientReceipt_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngredientReceiptItem" ADD CONSTRAINT "IngredientReceiptItem_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "IngredientReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngredientReceiptItem" ADD CONSTRAINT "IngredientReceiptItem_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngredientLot" ADD CONSTRAINT "IngredientLot_receiptItemId_ingredientId_fkey" FOREIGN KEY ("receiptItemId", "ingredientId") REFERENCES "IngredientReceiptItem"("id", "ingredientId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngredientLot" ADD CONSTRAINT "IngredientLot_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngredientMovement" ADD CONSTRAINT "IngredientMovement_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngredientMovement" ADD CONSTRAINT "IngredientMovement_lotId_ingredientId_fkey" FOREIGN KEY ("lotId", "ingredientId") REFERENCES "IngredientLot"("id", "ingredientId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngredientMovement" ADD CONSTRAINT "IngredientMovement_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recipe" ADD CONSTRAINT "Recipe_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recipe" ADD CONSTRAINT "Recipe_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipeItem" ADD CONSTRAINT "RecipeItem_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecipeItem" ADD CONSTRAINT "RecipeItem_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Protect ledger and valuation invariants even on maintenance writes.
ALTER TABLE "Ingredient" ADD CONSTRAINT "ingredient_balance" CHECK (
  quantity >= 0 AND "totalValueMinor" >= 0 AND (quantity > 0 OR "totalValueMinor" = 0)
  AND "lowStockThreshold" >= 0
  AND ("baseUnit" <> 'PCS' OR
    (quantity = trunc(quantity) AND "lowStockThreshold" = trunc("lowStockThreshold")))
);
ALTER TABLE "IngredientReceipt" ADD CONSTRAINT "ingredient_receipt_state" CHECK (
  opening = ("supplierId" IS NULL)
  AND (status = 'RECEIVED') = ("postedAt" IS NOT NULL)
  AND (status = 'RECEIVED') = ("postedById" IS NOT NULL)
  AND (status = 'RECEIVED') = ("requestId" IS NOT NULL)
  AND (status = 'RECEIVED') = (fingerprint IS NOT NULL)
  AND (status = 'CANCELLED') = ("cancelledAt" IS NOT NULL)
  AND (status = 'CANCELLED') = ("cancelledById" IS NOT NULL)
);
ALTER TABLE "IngredientReceiptItem" ADD CONSTRAINT "ingredient_line_amount"
  CHECK (quantity > 0 AND "totalCostMinor" >= 0);
ALTER TABLE "IngredientLot" ADD CONSTRAINT "lot_balance"
  CHECK (quantity >= 0 AND "totalValueMinor" >= 0 AND (quantity > 0 OR "totalValueMinor" = 0));
ALTER TABLE "IngredientMovement" ADD CONSTRAINT "movement_direction"
  CHECK (("quantityDelta" > 0 AND "valueDeltaMinor" >= 0)
      OR ("quantityDelta" < 0 AND "valueDeltaMinor" <= 0));
CREATE UNIQUE INDEX "ingredient_lot_initial" ON "IngredientMovement" ("lotId")
  WHERE reason IN ('OPENING', 'RECEIPT');
ALTER TABLE "Recipe" ADD CONSTRAINT "recipe_output" CHECK (version > 0 AND "expectedYield" > 0);
CREATE UNIQUE INDEX "recipe_active_output" ON "Recipe" ("productId") WHERE active;
ALTER TABLE "RecipeItem" ADD CONSTRAINT "recipe_quantity" CHECK (quantity > 0);

CREATE FUNCTION reject_ingredient_movement_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Ingredient movements are append-only';
END;
$$;
CREATE TRIGGER "ingredient_movement_append_only" BEFORE UPDATE OR DELETE ON "IngredientMovement"
FOR EACH ROW EXECUTE FUNCTION reject_ingredient_movement_change();
