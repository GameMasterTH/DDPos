-- Post-restore checks. All results must be empty, including during a stop on new holds.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

SELECT p.id AS invalid_reserved_stock
FROM "Product" p LEFT JOIN "StockReservation" r ON r."productId" = p.id AND r.status = 'ACTIVE'
GROUP BY p.id
HAVING coalesce(sum(r.qty), 0) > p."stockQty" OR (p."isBundle" AND count(r.id) > 0);

SELECT o.id AS invalid_order
FROM "Order" o LEFT JOIN "StockReservation" r ON r."orderId" = o.id
GROUP BY o.id
HAVING (o.status IN ('PENDING','COMPLETED','CANCELLED') AND bool_or(r.status = 'ACTIVE'))
    OR (o.status = 'READY' AND count(*) FILTER (WHERE r.status = 'ACTIVE') = 0)
    OR (o.status = 'COMPLETED') <> (count(*) FILTER (WHERE r.status = 'CONSUMED') > 0)
    OR (o.status = 'COMPLETED') <> (o."saleId" IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM "OrderItem" i WHERE i."orderId" = o.id);

-- Compare against the accepted composition, even if the catalog has changed.
WITH required AS (
  SELECT o.id, part->>'productId' AS sku, sum((part->>'qty')::bigint) AS qty
  FROM "Order" o
  CROSS JOIN LATERAL jsonb_array_elements(o.quote->'lines') AS line
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(line->'bundleComponentsSnapshot',jsonb_build_array(line))) AS part
  WHERE EXISTS (SELECT 1 FROM "StockReservation" r WHERE r."orderId" = o.id AND r.status IN ('ACTIVE','CONSUMED'))
  GROUP BY o.id, part->>'productId'
), held AS (
  SELECT "orderId" AS id, "productId" AS sku, sum(qty) AS qty
  FROM "StockReservation" WHERE status IN ('ACTIVE','CONSUMED') GROUP BY 1,2
)
SELECT id AS invalid_allocation, sku FROM required FULL JOIN held USING (id,sku)
WHERE required.qty IS DISTINCT FROM held.qty;

SELECT o.id AS invalid_payment
FROM "Order" o
LEFT JOIN "Sale" s ON s.id = o."saleId"
LEFT JOIN "Payment" p ON p."saleId" = s.id
LEFT JOIN "Shift" sh ON sh.id = s."shiftId"
WHERE o.status = 'COMPLETED' AND
  (p.id IS NULL OR sh."cashierId" IS DISTINCT FROM s."cashierId" OR p."amountMinor" <> s."totalMinor"
   OR s."totalMinor" IS DISTINCT FROM (o.quote->'pricing'->>'netTotalMinor')::int
   OR (SELECT count(*) FROM "OrderOperation" op WHERE op."orderId"=o.id AND op.action='ORDER_FULFILLED') <> 1);

WITH consumed AS (
  SELECT o."saleId", r."productId", r.qty FROM "Order" o JOIN "StockReservation" r
  ON r."orderId" = o.id WHERE r.status = 'CONSUMED'
), sales AS (
  SELECT m."saleId", m."productId", -sum(m.delta) AS qty
  FROM "InventoryMovement" m JOIN "Order" o ON o."saleId" = m."saleId"
  WHERE m.reason='SALE' GROUP BY 1,2
)
SELECT "saleId" AS invalid_consumption, "productId" FROM consumed FULL JOIN sales USING ("saleId","productId")
WHERE consumed.qty IS DISTINCT FROM sales.qty;

SELECT r.id AS invalid_line_trace
FROM "StockReservation" r LEFT JOIN "ReservationLine" l ON l."reservationId" = r.id
LEFT JOIN "OrderItem" i ON i.id = l."orderItemId"
GROUP BY r.id
HAVING bool_or(i."orderId" <> r."orderId")
    OR ((r.status <> 'RELEASED' OR count(l."orderItemId") > 0) AND sum(l.qty) IS DISTINCT FROM r.qty);

COMMIT;
