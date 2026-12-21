BEGIN;
LOCK TABLE "Product" IN ACCESS EXCLUSIVE MODE;

CREATE TABLE "Category" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL UNIQUE CHECK (btrim("name") <> ''),
  "parentId" TEXT REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "description" TEXT,
  "color" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  CHECK ("parentId" IS DISTINCT FROM "id")
);
CREATE INDEX "Category_parentId_idx" ON "Category"("parentId");

-- Preserve exact legacy labels, including case distinctions used by POS and reports.
INSERT INTO "Category" ("id", "name")
SELECT gen_random_uuid()::text, label
FROM (SELECT DISTINCT "category" AS label FROM "Product") labels;

ALTER TABLE "Product" ADD COLUMN "categoryId" TEXT;
UPDATE "Product" p SET "categoryId" = c."id"
FROM "Category" c WHERE c."name" = p."category";
ALTER TABLE "Product"
  ALTER COLUMN "categoryId" SET NOT NULL,
  ADD CONSTRAINT "Product_categoryId_fkey" FOREIGN KEY ("categoryId")
    REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Product_categoryId_idx" ON "Product"("categoryId");
ALTER TABLE "Product" DROP COLUMN "category";
COMMIT;
