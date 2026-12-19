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

```powershell
$env:PGPASSWORD = "<migrator-password>"
& 'C:\Program Files\PostgreSQL\18\bin\pg_restore.exe' `
  -h 127.0.0.1 -p 5432 -U ddpos_migrator `
  --clean --if-exists --no-owner --no-acl `
  -d ddpos_restore_verify `
  ".\backups\ddpos_YYYYMMDD_HHMMSS.dump"
Remove-Item Env:PGPASSWORD
```

After restore, verify row counts and invariants (`Sale` totals vs `SaleItem` sums, `Product.stockQty` vs `InventoryMovement` sums) before promoting any backup.
