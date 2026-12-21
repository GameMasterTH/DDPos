# DDPos — PostgreSQL Setup, Backup & Restore Procedure

## 1. Local PostgreSQL Isolation (Separate DB & Least-Privilege Roles)

DDPos uses the existing local PostgreSQL 18 instance (`127.0.0.1:5432`) with **dedicated databases and non-superuser roles**, completely isolated from any other local database (such as ProjectManagement).

- **Databases**:
  - `ddpos_dev` — local development database
  - `ddpos_test` — isolated database for `npm run test:integration`
- **Roles**:
  - `ddpos_migrator` — owns `ddpos_dev` / `ddpos_test` and runs `prisma migrate dev` / `prisma migrate deploy` (no `SUPERUSER`, no `CREATEROLE`, no `CREATEDB` in production)
  - `ddpos_app` — least-privilege runtime role (`CONNECT`, `USAGE` on `public`, `SELECT`/`INSERT`/`UPDATE`/`DELETE` on tables and `USAGE`/`SELECT` on sequences; cannot `DROP`/`ALTER` schema)

### One-time Admin SQL (run as PostgreSQL admin, replacing placeholder passwords)

```sql
CREATE ROLE ddpos_migrator LOGIN PASSWORD 'REPLACE_MIGRATOR_PASSWORD' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE ddpos_app      LOGIN PASSWORD 'REPLACE_APP_PASSWORD'      NOSUPERUSER NOCREATEDB NOCREATEROLE;

CREATE DATABASE ddpos_dev  OWNER ddpos_migrator;
CREATE DATABASE ddpos_test OWNER ddpos_migrator;

REVOKE ALL ON DATABASE ddpos_dev  FROM PUBLIC;
REVOKE ALL ON DATABASE ddpos_test FROM PUBLIC;
GRANT CONNECT ON DATABASE ddpos_dev  TO ddpos_app;
GRANT CONNECT ON DATABASE ddpos_test TO ddpos_app;
```

Then inside each database (`ddpos_dev` and `ddpos_test`), configure default privileges so tables created by `ddpos_migrator` are accessible to `ddpos_app`:

```sql
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO ddpos_app;
GRANT ALL ON SCHEMA public TO ddpos_migrator;

ALTER DEFAULT PRIVILEGES FOR ROLE ddpos_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ddpos_app;
ALTER DEFAULT PRIVILEGES FOR ROLE ddpos_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO ddpos_app;
```

## 2. Migration Policy

- Development: `npx prisma migrate dev` (creates/applies SQL migrations on `ddpos_dev`)
- Release / Production / Test CI: `npx prisma migrate deploy` (never run `prisma migrate reset` on production)
- Always run `npx prisma generate` after schema updates.

## 3. Backup & Restore (`pg_dump -Fc` / `pg_restore`)

On Windows with PostgreSQL 18, tools are at `C:\Program Files\PostgreSQL\18\bin\`. Never copy the live PostgreSQL data directory as a logical backup.

### Backup (Custom Format)

```powershell
$env:PGPASSWORD = "<migrator-or-backup-password>"
& 'C:\Program Files\PostgreSQL\18\bin\pg_dump.exe' `
  -h 127.0.0.1 -p 5432 -U ddpos_migrator `
  -Fc --no-owner --no-acl `
  -f ".\backups\ddpos_$(Get-Date -Format 'yyyyMMdd_HHmmss').dump" `
  ddpos_dev
Remove-Item Env:PGPASSWORD
```

### Restore Verification (Into a Separate Target Database)

Product images uploaded through Products are stored under `data/uploads/products`.
The database dump contains their URLs. Include the upload directory in the same
backup and restore it to the same relative path in the verification environment.
Keep both copies while checking that uploaded images open for a signed-in user.

```powershell
$env:PGPASSWORD = "<migrator-password>"
& 'C:\Program Files\PostgreSQL\18\bin\pg_restore.exe' `
  -h 127.0.0.1 -p 5432 -U ddpos_migrator `
  --clean --if-exists --no-owner --no-acl `
  -d ddpos_restore_verify `
  ".\backups\ddpos_YYYYMMDD_HHMMSS.dump"
Remove-Item Env:PGPASSWORD
```

After restore, verify row counts and run the read-only recovery verification queries below on `ddpos_restore_verify` before promoting any backup. Never restore directly over a live production database.

## 4. Read-Only Recovery Verification Queries

All queries below are strictly **read-only**, return only record IDs and mismatch details (never secrets or passwords), and should return **0 rows** on a healthy database.

### 4.1 Sale Header vs `SaleItem` Gross / Discount / Net (supports legacy `NULL` snapshots)

```sql
SELECT
  s."id",
  s."invoiceNo",
  s."status",
  COALESCE(s."grossTotalMinor", s."totalMinor") AS header_gross,
  COALESCE(si.sum_gross, 0) AS items_gross,
  s."discountTotalMinor" AS header_discount,
  COALESCE(si.sum_discount, 0) AS items_discount,
  s."totalMinor" AS header_net,
  COALESCE(si.sum_net, 0) AS items_net
FROM "Sale" s
LEFT JOIN (
  SELECT
    "saleId",
    COALESCE(SUM("lineTotalMinor"), 0)::bigint AS sum_gross,
    COALESCE(SUM("discountMinor"), 0)::bigint AS sum_discount,
    COALESCE(SUM(COALESCE("netLineTotalMinor", "lineTotalMinor")), 0)::bigint AS sum_net
  FROM "SaleItem"
  GROUP BY "saleId"
) si ON si."saleId" = s."id"
WHERE COALESCE(s."grossTotalMinor", s."totalMinor") <> COALESCE(si.sum_gross, 0)
   OR s."discountTotalMinor" <> COALESCE(si.sum_discount, 0)
   OR s."totalMinor" <> COALESCE(si.sum_net, 0)
   OR s."totalMinor" <> (COALESCE(s."grossTotalMinor", s."totalMinor") - s."discountTotalMinor");
```

### 4.2 `Payment` vs `Sale` (`CASH`-only baseline; void never deletes original payment)

```sql
SELECT
  s."id" AS sale_id,
  s."invoiceNo",
  s."totalMinor" AS sale_net,
  p."id" AS payment_id,
  p."method",
  p."amountMinor",
  p."receivedMinor",
  p."changeMinor"
FROM "Sale" s
LEFT JOIN "Payment" p ON p."saleId" = s."id"
WHERE p."id" IS NULL
   OR p."method" <> 'CASH'
   OR p."amountMinor" <> s."totalMinor"
   OR (p."receivedMinor" - p."changeMinor") <> p."amountMinor";
```

### 4.3 Physical Stock Ledger & Virtual Bundle Invariant

```sql
-- Physical products: stockQty must equal SUM(InventoryMovement.delta)
SELECT
  p."id",
  p."sku",
  p."stockQty",
  COALESCE(m.ledger_qty, 0) AS ledger_qty
FROM "Product" p
LEFT JOIN (
  SELECT "productId", COALESCE(SUM("delta"), 0)::bigint AS ledger_qty
  FROM "InventoryMovement"
  GROUP BY "productId"
) m ON m."productId" = p."id"
WHERE p."isBundle" = false
  AND p."stockQty" <> COALESCE(m.ledger_qty, 0);

-- Virtual bundles: must carry stockQty = 0 (availability is derived from components)
SELECT "id", "sku", "stockQty"
FROM "Product"
WHERE "isBundle" = true
  AND "stockQty" <> 0;
```

### 4.4 Out-of-Shift Void Audit Attribution Check

```sql
-- Lists out-of-shift voided sales missing SALE_VOIDED refundChannel metadata (expected to be classified as LEGACY_UNKNOWN)
SELECT
  s."id" AS sale_id,
  s."invoiceNo",
  s."totalMinor",
  COALESCE(s."refundConfirmedAt", s."voidedAt") AS refunded_at_utc,
  al."refundChannel"
FROM "Sale" s
LEFT JOIN LATERAL (
  SELECT a."metadata"->>'refundChannel' AS "refundChannel"
  FROM "AuditLog" a
  WHERE a."action" = 'SALE_VOIDED'
    AND a."entityType" = 'Sale'
    AND a."entityId" = s."id"
  ORDER BY a."createdAt" DESC
  LIMIT 1
) al ON TRUE
WHERE s."status" = 'VOIDED'
  AND s."voidedInShiftId" IS NULL
  AND al."refundChannel" IS DISTINCT FROM 'OUT_OF_SHIFT_MANAGER';
```
