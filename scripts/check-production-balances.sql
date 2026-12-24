-- Run alongside check-bakery-balances.sql after migration 20261224020000.
-- Expect no rows. All checks share one consistent snapshot.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

SELECT i.id AS invalid_batch_item
FROM "ProductionBatchItem" i
LEFT JOIN "IngredientMovement" m ON m."batchItemId" = i.id
GROUP BY i.id
HAVING (i."consumedQuantity", i."costMinor") IS DISTINCT FROM
       (-coalesce(sum(m."quantityDelta"), 0), -coalesce(sum(m."valueDeltaMinor"), 0));

SELECT b.id AS invalid_batch
FROM "ProductionBatch" b
JOIN "Recipe" r ON r.id = b."recipeId"
LEFT JOIN "InventoryMovement" m ON m."batchId" = b.id
WHERE (b."recipeSnapshot"->>'recipeId', b."recipeSnapshot"->>'productId',
       b."recipeSnapshot"->>'version') IS DISTINCT FROM (r.id, r."productId", r.version::text)
   OR NOT EXISTS (SELECT 1 FROM "ProductionBatchItem" i WHERE i."batchId" = b.id)
   OR coalesce(b."totalCostMinor", 0) IS DISTINCT FROM
      (SELECT sum(i."costMinor") FROM "ProductionBatchItem" i WHERE i."batchId" = b.id)
   OR (coalesce(b."actualYield", 0) > 0) <> (m.id IS NOT NULL)
   OR (m.id IS NOT NULL AND (m."productId", m.delta, m."valueDeltaMinor", m.reason)
      IS DISTINCT FROM (r."productId", b."actualYield", b."totalCostMinor", 'PRODUCTION_OUTPUT'::text));

SELECT b.id AS missing_operation
FROM "ProductionBatch" b LEFT JOIN "ProductionOperation" o ON o."batchId" = b.id
GROUP BY b.id
HAVING count(*) FILTER (WHERE o.action = 'PRODUCTION_PLANNED') <> 1
    OR count(*) FILTER (WHERE o.action = 'PRODUCTION_STARTED') <> (b."startedAt" IS NOT NULL)::int
    OR count(*) FILTER (WHERE o.action = 'PRODUCTION_COMPLETED') <> (b."completedAt" IS NOT NULL)::int;

SELECT p.id AS missing_valuation
FROM "Product" p LEFT JOIN "ProductValuation" v ON v."productId" = p.id
WHERE NOT p."isBundle" AND v."productId" IS NULL
  AND EXISTS (SELECT 1 FROM "ValuationActivation" WHERE id = 'FINISHED_GOODS');

SELECT v."productId" AS invalid_valuation
FROM "ProductValuation" v JOIN "Product" p ON p.id = v."productId"
LEFT JOIN "InventoryMovement" m ON m."productId" = p.id AND m."valueDeltaMinor" IS NOT NULL
GROUP BY v."productId", p.id
HAVING (p."stockQty", v."totalValueMinor") IS DISTINCT FROM
       (v."openingQty" + coalesce(sum(m.delta), 0),
        v."openingValueMinor" + coalesce(sum(m."valueDeltaMinor"), 0));

SELECT m.id AS invalid_return
FROM "IngredientMovement" m
LEFT JOIN "IngredientMovement" issue ON issue.id = m."originalMovementId"
WHERE (m.reason = 'PRODUCTION_RETURN') <> (m."originalMovementId" IS NOT NULL)
   OR (m."originalMovementId" IS NOT NULL AND
       (issue."lotId", issue."batchItemId", issue.reason) IS DISTINCT FROM
       (m."lotId", m."batchItemId", 'PRODUCTION_USE'::text));

SELECT issue.id AS excessive_return
FROM "IngredientMovement" issue
JOIN "IngredientMovement" m ON m."originalMovementId" = issue.id
GROUP BY issue.id
HAVING sum(m."quantityDelta") > -issue."quantityDelta"
    OR sum(m."valueDeltaMinor") > -issue."valueDeltaMinor"
    OR (sum(m."quantityDelta") = -issue."quantityDelta"
        AND sum(m."valueDeltaMinor") <> -issue."valueDeltaMinor");

SELECT i.id AS invalid_line_cost
FROM "SaleItem" i
WHERE i."cogsMinor" IS NOT NULL AND i."cogsMinor" IS DISTINCT FROM
  (SELECT CASE WHEN count(*) = count(part->>'costMinor')
          THEN sum((part->>'costMinor')::numeric) END
   FROM jsonb_array_elements(i."componentCosts") part);

WITH lines AS (
  SELECT i."saleId", sum(i."cogsMinor") AS cost
  FROM "SaleItem" i GROUP BY i."saleId" HAVING count(*) = count(i."cogsMinor")
), movements AS (
  SELECT "saleId", -sum("valueDeltaMinor") AS cost
  -- Historical manual adjustments may contain the literal note 'SALE'.
  FROM "InventoryMovement" WHERE reason = 'SALE' AND "saleId" IS NOT NULL
  GROUP BY "saleId" HAVING count(*) = count("valueDeltaMinor")
)
SELECT coalesce(l."saleId", m."saleId") AS invalid_sale_cost
FROM lines l FULL JOIN movements m USING ("saleId")
WHERE l.cost IS DISTINCT FROM m.cost;

COMMIT;
