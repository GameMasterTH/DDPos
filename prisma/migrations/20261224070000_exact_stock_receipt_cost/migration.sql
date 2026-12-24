BEGIN;

ALTER TABLE "StockReceiptItem" ADD COLUMN "totalCostMinor" BIGINT;

-- Legacy rows keep their unit cost. An exact total is the only cost basis on new total-cost rows.
ALTER TABLE "StockReceiptItem"
  ADD CONSTRAINT "StockReceiptItem_exact_cost"
  CHECK ("totalCostMinor" IS NULL OR
    ("unitCostMinor" IS NULL AND "totalCostMinor" BETWEEN 0 AND 2000000000000000));

COMMIT;
