-- CreateEnum
CREATE TYPE "PromotionType" AS ENUM ('BUY_X_GET_Y', 'PERCENT_DISCOUNT');

-- AlterTable Product
ALTER TABLE "Product"
  ADD COLUMN "isBundle" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable Sale
ALTER TABLE "Sale"
  ADD COLUMN "grossTotalMinor" INTEGER,
  ADD COLUMN "discountTotalMinor" INTEGER NOT NULL DEFAULT 0;

-- AlterTable SaleItem
ALTER TABLE "SaleItem"
  ADD COLUMN "discountMinor" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "netLineTotalMinor" INTEGER,
  ADD COLUMN "bundleComponentsSnapshot" JSONB;

-- CreateTable Promotion
CREATE TABLE "Promotion" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "PromotionType" NOT NULL DEFAULT 'BUY_X_GET_Y',
    "productId" TEXT,
    "buyQty" INTEGER,
    "freeQty" INTEGER,
    "discountBps" INTEGER,
    "maxApplications" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Promotion_pkey" PRIMARY KEY ("id")
);

-- CreateTable SaleDiscount
CREATE TABLE "SaleDiscount" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "promotionId" TEXT,
    "promotionNameSnapshot" TEXT NOT NULL,
    "promotionType" "PromotionType" NOT NULL,
    "ruleVersion" INTEGER NOT NULL,
    "discountMinor" INTEGER NOT NULL,
    "ruleSnapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaleDiscount_pkey" PRIMARY KEY ("id")
);

-- CreateTable BundleComponent
CREATE TABLE "BundleComponent" (
    "id" TEXT NOT NULL,
    "bundleProductId" TEXT NOT NULL,
    "componentProductId" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,

    CONSTRAINT "BundleComponent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Promotion_active_productId_idx" ON "Promotion"("active", "productId");

-- CreateIndex
CREATE INDEX "SaleDiscount_saleId_idx" ON "SaleDiscount"("saleId");

-- CreateIndex
CREATE UNIQUE INDEX "BundleComponent_bundleProductId_componentProductId_key" ON "BundleComponent"("bundleProductId", "componentProductId");

-- CreateIndex
CREATE INDEX "BundleComponent_componentProductId_idx" ON "BundleComponent"("componentProductId");

-- AddForeignKey
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaleDiscount" ADD CONSTRAINT "SaleDiscount_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaleDiscount" ADD CONSTRAINT "SaleDiscount_promotionId_fkey" FOREIGN KEY ("promotionId") REFERENCES "Promotion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BundleComponent" ADD CONSTRAINT "BundleComponent_bundleProductId_fkey" FOREIGN KEY ("bundleProductId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BundleComponent" ADD CONSTRAINT "BundleComponent_componentProductId_fkey" FOREIGN KEY ("componentProductId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Domain CHECK constraints (PostgreSQL invariants)
ALTER TABLE "Sale"
  ADD CONSTRAINT "Sale_discountTotalMinor_non_negative" CHECK ("discountTotalMinor" >= 0),
  ADD CONSTRAINT "Sale_grossTotalMinor_non_negative" CHECK ("grossTotalMinor" IS NULL OR "grossTotalMinor" >= 0);

ALTER TABLE "SaleItem"
  ADD CONSTRAINT "SaleItem_discountMinor_non_negative" CHECK ("discountMinor" >= 0),
  ADD CONSTRAINT "SaleItem_netLineTotalMinor_non_negative" CHECK ("netLineTotalMinor" IS NULL OR "netLineTotalMinor" >= 0);

ALTER TABLE "Promotion"
  ADD CONSTRAINT "Promotion_version_positive" CHECK ("version" > 0),
  ADD CONSTRAINT "Promotion_buyQty_positive" CHECK ("buyQty" IS NULL OR "buyQty" > 0),
  ADD CONSTRAINT "Promotion_freeQty_positive" CHECK ("freeQty" IS NULL OR "freeQty" > 0),
  ADD CONSTRAINT "Promotion_discountBps_range" CHECK ("discountBps" IS NULL OR ("discountBps" >= 1 AND "discountBps" <= 10000)),
  ADD CONSTRAINT "Promotion_maxApplications_positive" CHECK ("maxApplications" IS NULL OR "maxApplications" > 0);

ALTER TABLE "SaleDiscount"
  ADD CONSTRAINT "SaleDiscount_discountMinor_non_negative" CHECK ("discountMinor" >= 0);

ALTER TABLE "BundleComponent"
  ADD CONSTRAINT "BundleComponent_qty_positive" CHECK ("qty" > 0),
  ADD CONSTRAINT "BundleComponent_distinct_products" CHECK ("bundleProductId" <> "componentProductId");
