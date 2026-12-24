-- Phase 2 post-restore check. Expect zero rows for every query.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

-- Each posted line must have one original movement with its value and actor.
SELECT i.id AS invalid_receipt_line
FROM "IngredientReceiptItem" i
JOIN "IngredientReceipt" h ON h.id = i."receiptId"
LEFT JOIN "IngredientLot" l ON l."receiptItemId" = i.id
LEFT JOIN "IngredientMovement" m
  ON m."lotId" = l.id AND m.reason IN ('OPENING', 'RECEIPT')
WHERE (h.status = 'RECEIVED') <> (l.id IS NOT NULL)
   OR (h.status = 'RECEIVED' AND
       (i."ingredientId", i.quantity, i."totalCostMinor", h."postedById",
        CASE WHEN h.opening THEN 'OPENING' ELSE 'RECEIPT' END)
       IS DISTINCT FROM
       (m."ingredientId", m."quantityDelta", m."valueDeltaMinor", m."actorId", m.reason));

SELECT l.id AS invalid_lot
FROM "IngredientLot" l
LEFT JOIN "IngredientMovement" m ON m."lotId" = l.id
GROUP BY l.id
HAVING (l.quantity, l."totalValueMinor") IS DISTINCT FROM
       (sum(m."quantityDelta"), sum(m."valueDeltaMinor"))
    OR (l.quantity = 0 AND l."totalValueMinor" <> 0);

SELECT i.id AS invalid_ingredient
FROM "Ingredient" i
LEFT JOIN "IngredientLot" l ON l."ingredientId" = i.id
GROUP BY i.id
HAVING (i.quantity, i."totalValueMinor") IS DISTINCT FROM
       (coalesce(sum(l.quantity), 0), coalesce(sum(l."totalValueMinor"), 0))
    OR (i."baseUnit" = 'PCS' AND bool_or(l.quantity <> trunc(l.quantity)));

SELECT r.id AS invalid_recipe
FROM "Recipe" r LEFT JOIN "RecipeItem" ri ON ri."recipeId" = r.id
LEFT JOIN "Ingredient" i ON i.id = ri."ingredientId"
GROUP BY r.id
HAVING count(ri.id) = 0 OR bool_or(i."baseUnit" = 'PCS' AND ri.quantity <> trunc(ri.quantity));

SELECT "productId" AS invalid_revision_sequence
FROM "Recipe" GROUP BY "productId"
HAVING max(version) <> count(*) OR count(*) FILTER (WHERE active) <> 1
    OR max(version) FILTER (WHERE active) <> max(version);

SELECT p.id AS invalid_product
FROM "Product" p LEFT JOIN "InventoryMovement" m ON m."productId" = p.id
GROUP BY p.id
HAVING p."stockQty" <> coalesce(sum(m.delta), 0) OR (p."isBundle" AND p."stockQty" <> 0);

COMMIT;
