# DDPos (Daily Dolly Pos)

Single-store, **CASH-only** Point of Sale system built with **Next.js 16 (App Router + Turbopack)**, **React 19**, **Tailwind CSS v4**, **TypeScript**, and **PostgreSQL 18 + Prisma `7.10.1` (`@prisma/adapter-pg`)**.

## Implemented Capabilities

- **Currency & Timezone**: **THB (`฿`)** stored strictly as integer minor units (**satang = baht × 100**, zero floating-point math) and **`Asia/Bangkok`** timezone.
- **Custom Session Auth & RBAC**: Prisma `User` + `Session` (SHA-256 hashed 256-bit opaque token cookies, `HttpOnly`, `SameSite=Lax`, `Secure` in production), Node.js built-in `crypto.scrypt` password hashing, single-process in-memory login rate limiting, Next.js 16 `proxy.ts` + server-side DAL/Server Action RBAC (`MANAGER` vs `CASHIER`), and last-active-manager protection.
- **Products, Units & Variants**: PostgreSQL-backed Product CRUD (`SKU` uniqueness, `unitName`, `variantGroup`, configurable per-SKU `lowStockThreshold`, search, status filter, pagination, deactivate instead of hard delete) and atomic stock adjustments/ledger (`InventoryMovement` + `AuditLog`). Dedicated `Product.barcode` is intentionally not enabled (optional backlog; store has no barcode scanner).
- **Atomic Stock Conversion (`/products`)**: Manager-confirmed conversions (e.g., 1 whole cake → 8 slices) with deterministic lock order, conditional stock guards, idempotency fingerprints, and immutable `ruleSnapshot` entries on the shared `InventoryMovement` ledger.
- **Supplier & Stock Receiving (`/receiving`)**: Manager-only supplier directory, `DRAFT → RECEIVED / CANCELLED` receiving documents, idempotent draft/posting, immutable posted receipts, and per-SKU low-stock reorder list (cost never overwrites retail price or historical sales).
- **POS Checkout & Receipts (`/pos`, `/transactions`)**: Category filter chips, server-authoritative `Enter` SKU lookup, live `PRICE_CHANGED`/`OUT_OF_STOCK` recovery, atomic checkout with `requestId` + versioned fingerprint idempotency, immutable receipts with **`สำเนา (REPRINT)`** badge, and **A4 default** print layout (optional `58mm`/`80mm` terminal CSS layouts; physical thermal printer verification = `BLOCKED`).
- **Promotions & Virtual Bundles (`/promotions`)**: Server-authoritative non-stacking **Buy-4-Get-1** and basis-point percent discounts with `SaleDiscount` snapshots, plus virtual-SKU bundles whose POS availability is derived from active component stock (`min(floor(componentStock / qty))`) and which never create phantom stock.
- **Cashier Shifts & Cash Drawer (`/shifts`)**: CASH-only shifts with partial unique one-open-shift-per-cashier constraint, `SELECT ... FOR UPDATE` shift row locking across checkout/close/cash-movement/void, idempotent `openRequestId`/`closeRequestId`/`CashMovement.requestId`, cross-shift void attribution (never guessing another cashier's drawer; out-of-shift Manager refunds recorded explicitly as `OUT_OF_SHIFT_MANAGER`), and Manager-only audit reconciliation notes on closed shifts.
- **Sales Reports & CSV Export (`/reports`)**: Manager-only `RepeatableRead` sales-date reports grouped in `Asia/Bangkok` (UTC `timestamp without time zone` → `Asia/Bangkok`), net revenue per product/category (`COALESCE(netLineTotalMinor, lineTotalMinor)`), gross/discount/net summary, and UTF-8 BOM formula-safe CSV export (`GET /api/reports/export`).
- **Store Settings & Health Check (`/settings`, `/api/health`)**: Audited store/receipt settings with currency lock after first sale, structured JSON logging with recursive secret redaction, and `GET /api/health` readiness probe.

## Known Scope & Constraints

- **CASH-only**: Bank transfer / PromptPay (`DDPOS-011`, Phase 3) is **deferred** until approved.
- **Printing**: **A4 default**; physical thermal printer hardware test (`58mm`/`80mm`) is **`BLOCKED`** until hardware is available.
- **Barcode**: Separate `Product.barcode` field is optional backlog (store uses manual search / `SKU` `Enter` lookup).
- **No Offline Mode**: PostgreSQL must be reachable before checkout.

---

## Prerequisites

- **Node.js**: `v24.19.0` (or `>= 24.0`, `^22.12`, `^20.19`)
- **PostgreSQL**: Local PostgreSQL 18 (`127.0.0.1:5432`) with `psql`, `pg_dump`, `pg_restore`
- **PowerShell**: Windows PowerShell 5.1+ (note: if your workspace path contains `[ ]`, use `Set-Location -LiteralPath '...'`)

---

## 1. Install Dependencies & Generate Prisma Client

```powershell
npm ci
npm run db:generate
```

## 2. Provision Isolated PostgreSQL Databases & Least-Privilege Roles

DDPos uses dedicated databases (`ddpos_dev`, `ddpos_test`, `ddpos_restore_verify`) and non-superuser roles (`ddpos_migrator`, `ddpos_app`), isolated from any other local PostgreSQL database.

Run the provisioning script once (prompts for PostgreSQL admin credentials without echoing passwords, writes gitignored `.env`):

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\setup-local-postgres.ps1
```

Or follow the manual SQL steps in [docs/DATABASE_OPERATIONS.md](docs/DATABASE_OPERATIONS.md) and copy `.env.example` to `.env`.

## 3. Apply Migrations & Bootstrap Initial Manager

```powershell
# Apply SQL migrations to ddpos_dev (uses MIGRATION_DATABASE_URL)
npm run db:migrate:deploy

# Production-safe bootstrap: creates THB/Asia/Bangkok StoreSettings + initial MANAGER
# (uses BOOTSTRAP_MANAGER_USERNAME / BOOTSTRAP_MANAGER_PASSWORD from .env; no mock products)
npm run db:bootstrap
```

Optional **development-only** demo seed (refuses to run when `NODE_ENV=production`):

```powershell
npm run db:seed:demo
```

## 4. Build & Run

```powershell
# Development
npm run dev

# Production build & start
npm run build
npm run start
```

Verify readiness:

```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/health
```

---

## 5. Self-Host Production Hardening Checklist

- **HTTPS Reverse Proxy**: Place Next.js behind an HTTPS reverse proxy (e.g., Caddy / Nginx / IIS) so `Secure` session cookies are transmitted over TLS only.
- **Private Database Network**: Keep PostgreSQL bound to `127.0.0.1` / private network; never expose port `5432` to the public Internet.
- **Least-Privilege Runtime Role**: Set `DATABASE_URL` to `ddpos_app` (`NOSUPERUSER`, DML-only) and reserve `MIGRATION_DATABASE_URL` (`ddpos_migrator`) strictly for `npm run db:migrate:deploy`.
- **Migrations Policy**: Use `npm run db:migrate:deploy` for releases; never run `prisma migrate reset` on production.
- **Secrets**: Never commit `.env`; rotate `BOOTSTRAP_MANAGER_PASSWORD` and change the manager password after initial sign-in.
- **Security & Operations Runbook**: See [docs/OPERATIONS_RUNBOOK.md](docs/OPERATIONS_RUNBOOK.md) for single-process `LoginRateLimiter` scope, reverse-proxy/TLS requirements, logging/healthcheck hygiene, CI isolation, and recovery procedures.

---

## 6. Backup & Restore (`pg_dump -Fc` / `pg_restore`)

Never copy the live PostgreSQL data directory as a logical backup.

```powershell
# Create custom-format backup in ./backups/ (gitignored)
powershell -ExecutionPolicy Bypass -File .\scripts\backup-postgres.ps1

# Verify restore into separate verification database (RESTORE_VERIFY_DATABASE_URL)
powershell -ExecutionPolicy Bypass -File .\scripts\restore-postgres.ps1 -DumpFile .\backups\ddpos_dev_YYYYMMDD_HHMMSS.dump
```

Store encrypted backup copies off-host according to your store's RPO/RTO schedule and periodically verify restore integrity.

---

## 7. Verification Commands

> **Warning:** `npm run test:integration` and `npm run test:e2e` execute `TRUNCATE ... CASCADE`. Always verify `TEST_DATABASE_URL` points strictly to isolated **`ddpos_test`**.

```powershell
npm run lint
npx tsc --noEmit
npm run test
npm run test:integration
npm run test:e2e   # after npm run build
npm run build
npm audit
```

---

## 8. Troubleshooting

- **`fe_sendauth: no password supplied` / `password authentication failed`**: Verify `.env` credentials match `ddpos_app` / `ddpos_migrator` and check `pg_hba.conf` uses `scram-sha-256` on `127.0.0.1/32`.
- **`relation "..." does not exist` in integration tests**: Apply migrations to `TEST_DATABASE_URL` (`ddpos_test`) before running `npm run test:integration`.
- **PowerShell path errors with `[ ]` brackets**: Always use `Set-Location -LiteralPath` and `-LiteralPath` on cmdlets.
- **Prisma CLI version mismatch**: Pin exact `7.10.1` for `prisma`, `@prisma/client`, and `@prisma/adapter-pg` (do not install unpinned `prisma@latest`).
