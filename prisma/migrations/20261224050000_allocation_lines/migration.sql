ALTER TABLE "Order" ADD COLUMN channel TEXT NOT NULL DEFAULT 'STORE'
  CHECK (channel IN ('STORE', 'LINE'));
ALTER TABLE "OrderOperation" ADD COLUMN "acceptedQuote" JSONB;
CREATE TABLE "ReservationLine" (
  "reservationId" TEXT NOT NULL REFERENCES "StockReservation"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "orderItemId" TEXT NOT NULL REFERENCES "OrderItem"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  qty INTEGER NOT NULL CHECK (qty > 0),
  PRIMARY KEY ("reservationId", "orderItemId")
);
CREATE INDEX "ReservationLine_orderItemId_idx" ON "ReservationLine"("orderItemId");
-- Expand only verifiable current quotes. Superseded allocations have no recoverable quote.
INSERT INTO "ReservationLine" ("reservationId", "orderItemId", qty)
SELECT r.id, i.id, (part->>'qty')::integer
FROM "Order" o
CROSS JOIN LATERAL jsonb_array_elements(o.quote->'lines') line
CROSS JOIN LATERAL jsonb_array_elements(coalesce(line->'bundleComponentsSnapshot', jsonb_build_array(line))) part
JOIN "OrderItem" i ON i."orderId"=o.id AND i."productId"=line->>'productId'
JOIN "StockReservation" r ON r."orderId"=o.id AND r."productId"=part->>'productId'
WHERE r.status IN ('ACTIVE','CONSUMED');
