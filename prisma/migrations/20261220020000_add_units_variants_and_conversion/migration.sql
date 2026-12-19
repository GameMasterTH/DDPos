-- AlterTable Product
ALTER TABLE "Product"
  ADD COLUMN "unitName" TEXT NOT NULL DEFAULT 'pcs',
  ADD COLUMN "variantGroup" TEXT,
  ADD COLUMN "lowStockThreshold" INTEGER NOT NULL DEFAULT 5;

-- AlterTable SaleItem
ALTER TABLE "SaleItem"
  ADD COLUMN "unitNameSnapshot" TEXT NOT NULL DEFAULT 'pcs';

-- CreateTable ConversionRule
CREATE TABLE "ConversionRule" (
    "id" TEXT NOT NULL,
    "sourceProductId" TEXT NOT NULL,
    "targetProductId" TEXT NOT NULL,
    "outputQtyPerSource" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConversionRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable StockConversion
CREATE TABLE "StockConversion" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "requestFingerprint" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "ruleVersion" INTEGER NOT NULL,
    "sourceProductId" TEXT NOT NULL,
    "targetProductId" TEXT NOT NULL,
    "sourceQty" INTEGER NOT NULL,
    "targetQty" INTEGER NOT NULL,
    "ruleSnapshot" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockConversion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Product_variantGroup_idx" ON "Product"("variantGroup");

-- CreateIndex
CREATE INDEX "ConversionRule_sourceProductId_targetProductId_active_idx" ON "ConversionRule"("sourceProductId", "targetProductId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "StockConversion_requestId_key" ON "StockConversion"("requestId");

-- CreateIndex
CREATE INDEX "StockConversion_createdAt_idx" ON "StockConversion"("createdAt");

-- CreateIndex
CREATE INDEX "StockConversion_sourceProductId_idx" ON "StockConversion"("sourceProductId");

-- CreateIndex
CREATE INDEX "StockConversion_targetProductId_idx" ON "StockConversion"("targetProductId");

-- AddForeignKey
ALTER TABLE "ConversionRule" ADD CONSTRAINT "ConversionRule_sourceProductId_fkey" FOREIGN KEY ("sourceProductId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversionRule" ADD CONSTRAINT "ConversionRule_targetProductId_fkey" FOREIGN KEY ("targetProductId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockConversion" ADD CONSTRAINT "StockConversion_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "ConversionRule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockConversion" ADD CONSTRAINT "StockConversion_sourceProductId_fkey" FOREIGN KEY ("sourceProductId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockConversion" ADD CONSTRAINT "StockConversion_targetProductId_fkey" FOREIGN KEY ("targetProductId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockConversion" ADD CONSTRAINT "StockConversion_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Domain CHECK constraints (PostgreSQL invariants)
ALTER TABLE "Product"
  ADD CONSTRAINT "Product_lowStockThreshold_non_negative" CHECK ("lowStockThreshold" >= 0);

ALTER TABLE "ConversionRule"
  ADD CONSTRAINT "ConversionRule_outputQtyPerSource_positive" CHECK ("outputQtyPerSource" > 0),
  ADD CONSTRAINT "ConversionRule_distinct_products" CHECK ("sourceProductId" <> "targetProductId"),
  ADD CONSTRAINT "ConversionRule_version_positive" CHECK ("version" > 0);

ALTER TABLE "StockConversion"
  ADD CONSTRAINT "StockConversion_qty_positive" CHECK ("sourceQty" > 0 AND "targetQty" > 0);
