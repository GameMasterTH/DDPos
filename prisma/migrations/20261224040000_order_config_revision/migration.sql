ALTER TABLE "Product" ADD COLUMN "orderRevision" INTEGER NOT NULL DEFAULT 0;

-- Remember transient eligibility changes even if a SKU is reactivated before pickup.
CREATE FUNCTION bump_order_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.active, NEW.sku, NEW."isBundle", NEW."unitName")
     IS DISTINCT FROM (OLD.active, OLD.sku, OLD."isBundle", OLD."unitName") THEN
    NEW."orderRevision" := OLD."orderRevision" + 1;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER product_order_revision BEFORE UPDATE OF active, sku, "isBundle", "unitName"
ON "Product" FOR EACH ROW EXECUTE FUNCTION bump_order_revision();
