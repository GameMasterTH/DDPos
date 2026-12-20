# DDPos — Security & Operations Runbook

> **Scope:** Single-store, cash-only self-hosted deployment (`THB` satang, `Asia/Bangkok`, A4 printing default).  
> **Baseline:** `main` HEAD `f5d4f3c92c9c377f9ce3468c4e32e036fdbd01be` (Core MVP `DDPOS-001`..`DDPOS-007` complete).  
> **Database setup, backup, and restore commands:** See [DATABASE_OPERATIONS.md](DATABASE_OPERATIONS.md).

---

## 1. Confirmed Operating Profile

| Setting | Current Approved Policy |
| --- | --- |
| Currency & Timezone | `THB` (integer satang = baht × 100, `฿`), `Asia/Bangkok` |
| Payment Methods | **`CASH`-only** (bank transfer / PromptPay deferred until approved) |
| Printing | **A4 default** (no physical thermal printer installed yet; hardware test = `BLOCKED`) |
| Topology | Single-store, single-database, single-process Next.js modular monolith (no offline mode; PostgreSQL must be reachable before checkout) |
| Terminal / Network | Desktop Chromium-based browser over private LAN or Tailscale behind an HTTPS reverse proxy |
| Prisma Pin | Keep `prisma`, `@prisma/client`, and `@prisma/adapter-pg` strictly pinned at **`7.10.1`** (npm `latest` points to `8.0.0-rc.45`; Brain Note `f345dadd`) |

---

## 2. Accepted Security Limitations (Single-Process Self-Host)

1. **In-memory `LoginRateLimiter` (`lib/server/rate-limit.ts`)**
   - Stores attempt buckets in a process-local `Map` (`5` failed attempts per `15 min` window, `MAX_BUCKETS = 5_000`).
   - State **resets on process restart** and is **not shared across multiple Node.js processes or replicas**.
   - Acceptable while DDPos runs as a single self-hosted Node.js instance. Revisit with shared storage (PostgreSQL/reverse-proxy rate limiting) before scaling to multiple processes.
2. **`X-Forwarded-For` Client Key (`modules/users/actions.ts`)**
   - Login rate-limiting keys combine the first hop of `x-forwarded-for` (or `"local"`) with lowercased username.
   - Your HTTPS reverse proxy (Caddy / Nginx / IIS) **must strip or overwrite untrusted client-supplied `X-Forwarded-For` headers** so attackers cannot rotate spoofed headers to evade throttling.
3. **Session Cookies & TLS (`lib/server/auth.ts`, `proxy.ts`)**
   - Cookies (`ddpos_session`) are `HttpOnly`, `SameSite=Lax`, 12-hour TTL, and `Secure` when `NODE_ENV=production`.
   - Always terminate TLS at the reverse proxy in production; browsers will drop `Secure` cookies over plain HTTP on non-localhost LAN addresses.
   - `proxy.ts` performs an optimistic cookie-presence redirect only; full DB session verification and RBAC run in Server Components, DAL helpers, and Server Actions.
4. **Reverse-Proxy Security Headers (`next.config.ts`)**
   - `next.config.ts` does not inject custom HTTP security headers yet. Configure `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: same-origin` at the reverse proxy (or add them in a dedicated hardening change).
5. **Database Network & Least Privilege**
   - Bind PostgreSQL strictly to `127.0.0.1` or a private interface — never expose port `5432` publicly.
   - Run the application with `ddpos_app` (`NOSUPERUSER`, DML-only) via `DATABASE_URL`; reserve `ddpos_migrator` (`MIGRATION_DATABASE_URL`) strictly for `npm run db:migrate:deploy` and backups.

---

## 3. Logging & Healthcheck Hygiene

- **Structured Logger (`lib/server/logger.ts`)**
  - Outputs single-line JSON (`{ ts, level, event, meta? }`).
  - Redacts sensitive keys **case-insensitively and recursively** (including `password`, `passwordHash`, `token`, `tokenHash`, `cookie`, `set-cookie`, `secret`, `authorization`, `database_url`, `migration_database_url`, `test_database_url`, `restore_verify_database_url`, `pgpassword`, `bootstrap_manager_password`).
  - Circular references are replaced with `"[Circular]"`.
  - Audit result (Phase 0): no raw `console.log`/`warn`/`error`/`info` or direct `process.env` reads exist in `app/`, `components/`, or `modules/`.
- **Readiness Endpoint (`GET /api/health` in `app/api/health/route.ts`)**
  - Marked `force-dynamic`; executes `SELECT 1` against PostgreSQL.
  - Returns only `{ status, database, timestamp }` (`200 ok` or `503 degraded`) and never exposes stack traces, DB URLs, hostnames, or credentials.
  - Logs `healthcheck_db_failed` without raw error objects on failure.

---

## 4. Test & CI Isolation Policy

- **CRITICAL:** Both `npm run test:integration` and `npm run test:e2e` execute **`TRUNCATE TABLE ... RESTART IDENTITY CASCADE`** against `TEST_DATABASE_URL`.
- Verify `TEST_DATABASE_URL` targets **`ddpos_test`** (never `ddpos_dev` or a production database) before running them locally.
- GitHub Actions CI (`.github/workflows/ci.yml`) provisions an ephemeral `postgres:18` service container with an isolated `ddpos_test` database and runs:
  1. `npm ci`
  2. Prisma `7.10.1` exact-pin check
  3. `npm run db:generate`
  4. `npm run lint`
  5. `npx tsc --noEmit`
  6. `npm run test`
  7. `npm run db:migrate:deploy` (against ephemeral `ddpos_test`)
  8. `npm run test:integration` (against ephemeral `ddpos_test`)
  9. `npm run build`
- `npm run test:e2e` remains part of local/pre-release verification on `ddpos_test` after `npm run build`.

---

## 5. Deployment, Migration & Recovery

1. **Pre-deploy**
   - Confirm local/CI gates pass (`lint`, `tsc`, `test`, `test:integration`, `build`).
   - Confirm `prisma`, `@prisma/client`, and `@prisma/adapter-pg` remain pinned at `7.10.1`.
   - Create a logical backup (`pg_dump -Fc`) using `scripts\backup-postgres.ps1` before applying migrations.
2. **Release**
   - `npm ci`
   - `npm run db:generate`
   - `npm run db:migrate:deploy` (uses `MIGRATION_DATABASE_URL` — never run `prisma migrate reset` in production)
   - `npm run build`
   - Restart the single Node.js process (`npm run start`) behind the HTTPS reverse proxy.
   - Verify `GET /api/health` returns `200` (`status: "ok"`, `database: "ok"`).
3. **Rollback / Recovery**
   - Prefer **additive migrations** (`expand -> backfill -> switch -> contract`) and forward fixes over destructive rollbacks.
   - If a release fails before schema changes, redeploy the previous build and restart.
   - If database recovery is required, restore the latest `.dump` into `ddpos_restore_verify` first using `scripts\restore-postgres.ps1`, run the read-only recovery verification queries in [DATABASE_OPERATIONS.md](DATABASE_OPERATIONS.md#4-read-only-recovery-verification-queries) (including `Sale.totalMinor == SUM(COALESCE(SaleItem.netLineTotalMinor, SaleItem.lineTotalMinor))`, gross/discount/net reconciliation, `Payment` checks, physical `Product.stockQty == SUM(InventoryMovement.delta)` excluding virtual bundles, and out-of-shift refund attribution), then promote according to RPO/RTO policy.
4. **Confirmed Hardening Policies (P1-01 / P1-02)**
   - **Out-of-Shift Refunds (P1-01):** Managers may void sales without an open shift using the **manager cash reserve**. These voids keep `voidedInShiftId = NULL` (never attributed to another cashier's shift or a closed shift snapshot) and appear in the Manager-only **Out-of-Shift Refund Reconciliation** table in `/reports` (and `/api/reports/export?type=out-of-shift-refunds`), grouped strictly by refund date (`Asia/Bangkok`) and labeled `OUT_OF_SHIFT_MANAGER` (or `LEGACY_UNKNOWN` if historical audit metadata is missing).
   - **Virtual Bundle Conversion (P1-02):** A physical product with `stockQty > 0` cannot be converted into a virtual bundle until its stock is adjusted to `0`. `checkoutSale` acquires `FOR UPDATE` row locks on involved `Product` IDs in ascending order (`Shift -> Product`) so bundle configuration cannot change mid-checkout and concurrent checkouts serialize without lock-upgrade deadlocks, and `voidSale` always restores stock from the historical `bundleComponentsSnapshot`.
4. **Secrets Rotation**
   - Never commit `.env` or backup dumps.
   - Change the bootstrapped manager password immediately after first login and remove/rotate `BOOTSTRAP_MANAGER_PASSWORD` in `.env`.

---

## 6. Product Branding Inventory

Current consistent naming convention across the repository (historical `Sale.storeSnapshot` records and default `StoreSettings.storeName` remain untouched):

- **Repository / technical identifiers**: `DDPos`, `ddpos_dev`, `ddpos_test`, `ddpos_restore_verify`, `ddpos_app`, `ddpos_migrator`, `ddpos_session`, `ddposLoginRateLimiter`, `"daily-dolly-pos"` (`package.json`, `package-lock.json`).
- **Store / display branding**: `Daily Dolly Pos v0.1.0` (`components/layout/Sidebar.tsx:111`), `Marvelle POS` (`app/layout.tsx`, `app/(auth)/login/page.tsx`, `app/(protected)/dashboard/page.tsx`), `Marvelle Cake` default store name & receipt footer (`.env.example`, `prisma/bootstrap.ts`, `prisma/seed.demo.ts`, `modules/sales/service.ts`, `modules/settings/service.ts`, `components/pos/ReceiptModal.tsx`, `components/settings/StoreSettingsPanel.tsx`).
- **Completed alignment (`DDPOS-008`)**:
  - Updated `components/layout/Sidebar.tsx:111` from `Marvelle POS v0.4.0` to `Daily Dolly Pos v0.1.0` to match `package.json` `"version": "0.1.0"`.
  - Updated `"name"` in `package.json` and `package-lock.json` from `"marvelle-pos-system"` to `"daily-dolly-pos"`.
  - Historical `Sale.storeSnapshot` records and default `StoreSettings.storeName` were intentionally left untouched.

---

## 7. Dependency Audit Finding (`npm audit` — Resolved)

- Previously, `npm audit` and `npm audit --omit=dev` reported **3 high** advisories in the transitive Prisma CLI chain: `effect <=3.22.0` → `@prisma/config >=6.13.0-dev.1` → `prisma >=6.13.0-dev.1` (**GHSA-7589-6fvf-x4pw**, ReDoS in `Schema.TemplateLiteral` compiled regex).
- **Resolved via `package.json` override**: `"overrides": { "effect": "3.22.6" }` upgrades only `effect` from `3.20.0` to `3.22.6` while keeping `prisma`, `@prisma/client`, and `@prisma/adapter-pg` strictly pinned at **`7.10.1`** (Brain Note `f345dadd`).
- **Do NOT run `npm audit fix --force`**: still never downgrade/upgrade Prisma across major versions away from `7.10.1`.
- Verification: `npm audit` reports `found 0 vulnerabilities` (exit `0`), `npx prisma validate` succeeds, and `npm run db:generate` generates Prisma Client `7.10.1` cleanly. Remove the override only once a `7.x` patch of `prisma` / `@prisma/config` updates `effect` natively to `>=3.22.1`.
