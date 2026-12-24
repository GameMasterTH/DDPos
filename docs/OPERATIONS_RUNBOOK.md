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

### Bakery baseline rehearsal

Use an isolated PostgreSQL 18 cluster bound to loopback, dedicated port, and disposable non-superuser role. Verify the server data directory as the test cluster operator. Check `current_database()`, `current_user`, and `inet_server_port()` before any destructive step. Use `ddpos_test` for migrations and tests. Set DATABASE_URL, MIGRATION_DATABASE_URL and TEST_DATABASE_URL explicitly to the same verified endpoint before invoking Prisma. Never inherit a migration target from the development .env. Stop on any mismatch.

Vitest integration setup and Playwright global setup verify TEST_DATABASE_URL and the connected database, user, server address and port. Use 127.0.0.1 and either no query or exactly `?schema=public`. The pinned GitHub Actions PostgreSQL service may return a private bridge address for ddpos_ci on port 5432. Only use a dedicated stable listener. Keep the tests sequential across runners.

Under the current ddpos_test-only approval, rehearse recovery inside that disposable database by extracting the trusted custom archive with pg_restore and executing the recovery SQL inside BEGIN and ROLLBACK with psql -X -v ON_ERROR_STOP=1. Confirm table contents and reconciliation before rollback. Never run scripts/restore-postgres.ps1 under this approval. For a separately approved restore rehearsal, that script accepts only RESTORE_VERIFY_DATABASE_URL for 127.0.0.1/ddpos_restore_verify, with a non-superuser and clean PGSERVICE, PGHOSTADDR and PGOPTIONS. It verifies identity and runs pg_restore --clean --if-exists --single-transaction --exit-on-error. A successful run replaces the verification copy. On failure confirm the previous contents remain intact.

The backup and restore scripts read the working copy's own `.env` directly. Process overrides alone cannot redirect those scripts. Check the migrator URL, app fallback, test URL, and restore URL without printing credentials. The restore script uses `--clean`. Rehearse the round trip with a disposable marker before migrations, then repeat with representative sale and inventory records. Compare counts and historical snapshots and run [recovery SQL](DATABASE_OPERATIONS.md#4-read-only-recovery-verification-queries). Review legacy refund rows individually. Verify uploads separately for a store recovery.

Run integration and Playwright sequentially when sharing the same disposable database. Treat a virtual SKU with nonzero stock as a release blocker. Review the [Phase 0 findings](DDPOS_BAKERY_PHASE_0.md) before enabling any bakery workflow. A future rollback to pre-reservation software requires clearing active holds under approved policy and reconciling stock first. Preserve valuation-aware processing after COGS activation or suspend affected writes pending reconciliation.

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

## 7. Dependency audit history

- Previously, `npm audit` and `npm audit --omit=dev` reported **3 high** advisories in the transitive Prisma CLI chain: `effect <=3.22.0` → `@prisma/config >=6.13.0-dev.1` → `prisma >=6.13.0-dev.1` (**GHSA-7589-6fvf-x4pw**, ReDoS in `Schema.TemplateLiteral` compiled regex).
- **Resolved via `package.json` override**: `"overrides": { "effect": "3.22.6" }` upgrades only `effect` from `3.20.0` to `3.22.6` while keeping `prisma`, `@prisma/client`, and `@prisma/adapter-pg` strictly pinned at **`7.10.1`** (Brain Note `f345dadd`).
- **Do NOT run `npm audit fix --force`**: still never downgrade/upgrade Prisma across major versions away from `7.10.1`.
- At the time of the effect override, `npm audit` reported `found 0 vulnerabilities` (exit `0`), `npx prisma validate` succeeds, and `npm run db:generate` generates Prisma Client `7.10.1` cleanly. Remove the override only once a `7.x` patch of `prisma` / `@prisma/config` updates `effect` natively to `>=3.22.1`.

Phase 0 later reported two high entries in the Prisma/mysql2 chain. The Prisma-scoped mysql2 3.25.0 override cleared both audits. Keep the Prisma 7.10.1 pin. Review the [baseline evidence](DDPOS_BAKERY_PHASE_0.md) and repeat both audits when changing the lockfile.

## 8. Bakery ingredients and recipes

Leave BAKERY_INGREDIENTS_ENABLED unset or false unless the Phase 2 release has been accepted and authorized. This server setting controls both manager routes, menu entries and all corresponding server actions. Restart the application after changing it. Cashiers have no ingredient or recipe access. Enable only in an isolated rehearsal for tests, including the manager opening, lot reconciliation and recipe scaling browser workflow.

1. Verify the database role, host, port, database name and destination of each backup and restore. Rehearse the additive 20261224000000_ingredients_recipes migration on an isolated copy. Compare the historical sales, payments, product balances, bundle components and receipt lines with the original.
2. Record each measured opening before the first normal receipt. Enter the actual value for each line in baht. Use separate lines for distinct lots, including label expiry and supplier lot where available. Review the draft before posting. On uncertain network outcome, retry the same operation or reload the document status. Do not re-enter a posted opening.
3. For each ingredient use the lot reconciliation view. Compare total balance and satang with the sum of remaining lots and each lot with signed movements. Every received line must have exactly one internal lot and other states must have none. Investigate a mismatch before production consumption. Never edit movement history.
4. To roll back, stop ingredient and recipe writes, drain requests, record the last posted IDs and audit timestamps, disable the setting and retain the expanded database. The previous app can run against it before production, reservations and finished-goods valuation activate. A pre-expansion backup can only serve as a recovery point when all subsequent writes are accounted for. Restore separately, reconcile all later receipts and POS activity and obtain approval before replacement. No loss of accepted writes is authorized.

On the isolated restored database, run `psql -X -v ON_ERROR_STOP=1 -f scripts/check-bakery-balances.sql`. All six read-only checks must return zero rows. Compare sorted rows and counts against the source separately to detect missing records.

### Tablet checkout rehearsal

Physical iPad testing is optional by owner decision. Tailscale access is planned for later. If device testing is requested, use the [physical iPad checklist](DDPOS_IPAD_UAT.md) and [results template](DDPOS_IPAD_UAT_RESULTS.csv) for BAK-011 / AC-11b.

Use only the isolated ddpos_test environment after the backup and restore checks. Both Playwright profiles reset test data. Run them sequentially. The default profile uses a production build and Chromium. To run the extra touch rehearsal with WebKit installed, set E2E_TABLET_WEBKIT=true for the test process and run npm run test:e2e. Unset the variable for the full suite. The WebKit profile uses loopback development mode. Do not expose the development server.

For the optional AC-11b check use a physical iPad and a separately approved HTTPS test environment. Record the device, OS, Safari version, build, orientation, tester, time and result for each step. Use synthetic products and test cash only.

1. Sign in as manager, inspect the menu and scroll to its last action. Repeat as cashier and verify restricted pages stay unavailable.
2. Open a cashier shift. In portrait add a product by touch, change quantity and open the cart. Rotate with the cash keyboard open. Check that the amount and confirm control remain accessible. Repeat starting in landscape.
3. Check pending controls and recover from a failed submission on isolated data. Before repeating a payment after an uncertain outcome, inspect transaction history. Verify one receipt, one payment, one physical decrement and the expected drawer total.
4. Open the original receipt and a reprint. With A4 selected, check the Safari print preview for a short and a multi-page receipt. Check Thai glyphs, totals, footer and the reprint marker. Confirm no application controls, duplicate pages or clipped lines. Record any printer hardware limitation separately.

### Production batches and valuation rehearsal

Leave BAKERY_PRODUCTION_ENABLED unset or false outside isolated verification. The page and actions also require BAKERY_INGREDIENTS_ENABLED and manager permission. Live activation and rollout are not authorized. Never insert test activation rows into live data. Rehearse the manager's opening count on /production using synthetic data only. Count every physical SKU including inactive products and enter actual total values. An empty SKU has zero value. The server rejects mismatches against Product and the physical ledger. Confirmation records the UTC instant and Bangkok date and starts first-sale snapshots immediately. Activation persists independently of the page feature flag.

After activation, enter the actual total cost for each finished-goods receipt line. For three items costing ฿100 together enter ฿100.00. Migration `20261224070000_exact_stock_receipt_cost` adds a nullable satang total. Legacy drafts still use unit cost times quantity. A missing cost blocks posting after activation. Preserve a reader and writer that understand exact totals during rollback, or suspend receiving until reconciliation. Never downgrade an active catalog to software unaware of reservations or valuation.

Adjustments adding stock and returns of pre-cutover sales use the current weighted average when stock remains. At zero stock a manager enters actual total value. New products with opening units need actual total value. A covered void restores the original sale cost. Never replace an unknown historical COGS with zero. Demo seed stops after activation. Investigate any physical SKU missing its valuation before further stock writes.

During production select each recipe ingredient and eligible lots through the labelled Bangkok expiry date. Return unused material only to the original lot before completion, with a reason. Close unrecoverable material as waste. Zero sellable yield posts a loss and no output. Do not reopen completed batches.

Before changing the schema, stop writers, identify the target and verify an isolated restore of the backup. After migration 20261224020000, run both scripts/check-bakery-balances.sql and scripts/check-production-balances.sql with psql -X -v ON_ERROR_STOP=1 against the restored copy. Expect zero rows in each result. Compare sorted records and counts for sales, receipts, ingredients, batches, operations, valuations and movements with the source. Investigate mismatches before resuming writes.

The prior application was exercised only before production or valuation writes. After the first such write, disable production and stop stock writers. An older binary can bypass valuation guards. Preserve the database and reconcile operations against movements before a forward fix. A pre-change restore would discard subsequent transactions and requires separate recovery authorization. For an uncertain batch response check the original batch and operation before retrying with the same actor, request ID and payload.

### Orders and reservations

Keep BAKERY_ORDERS_ENABLED and BAKERY_RESERVATIONS_ENABLED false outside approved tests. Check migrations 20261224030000, 20261224040000 and 20261224050000 before using the order UI. In an isolated rehearsal, enable orders alone to create drafts. Confirm that drafts have no holds or payments. With both options enabled, verify a quote and confirm. A shortage leaves the whole order unallocated. Allocate when all components are available. Mark READY only after full allocation. Each operator needs their own open shift at cash collection.

After the scheduled time a manager approves late collection or cancels. After midnight in Bangkok review late collection again and re-confirm the quote for that day. Changes to SKU eligibility or bundle contents suspend fulfillment. Original stock remains held until the new allocation succeeds or a manager cancels. Check order number and linked receipt before repeating any uncertain payment. Only the original operator can replay it. A manager voids only after a complete resellable return and cash refund. Keep the completed order and its sale link.

To stop new reservations, keep orders enabled and set BAKERY_RESERVATIONS_ENABLED=false on every instance. Restart with the new environment in the isolated rehearsal. This also pauses pickup processing. Staff can view holds, and the manager can cancel and release them. To finish existing pickups, use the reservation-aware version under controlled access after checks. Neither disabling a flag nor midnight releases stock. Verify counts and quantities of ACTIVE holds before and after the change. Check scripts/check-order-balances.sql alongside both existing balance scripts on the isolated restore. All queries should return zero rows. Compare counts and sorted data with the source separately. Preserve operation IDs, sale links and audit history.

Never revert to a binary unaware of reservations with active holds. Even after all holds are resolved, preserve access to historical orders and use a valuation-aware version if costs have been activated. A restore to a previous point can lose subsequent sales and requires separate authorization.

### Phase 5 activity reconciliation

Use Reports → activity and its CSV to compare sales at sale time and reversals at refund time, using Bangkok dates. Reconcile the attributed shift with cash sales and confirmed refunds separately from opening cash and other movements. A refund without confirmed drawer attribution stays in the unassigned group. The older status tables classify original receipts by their current status. Keep current inventory and pickup demand separate from cash. The CSV includes amounts in satang for activity, the UTC cutover, ingredient cost basis, counts of known and unknown lines, and blank unavailable results. Above 5,000 data rows the export fails explicitly. Narrow the dates for activity. Stock is always current, so a large catalog alone can exceed the limit.

### Test database controls

Use one disposable role and explicitly set DATABASE_URL, MIGRATION_DATABASE_URL and TEST_DATABASE_URL to the same isolated endpoint before starting a process. Never rely on a shell assignment to DATABASE_URL alone. Prisma loads the migrator URL from dotenv first when it is present. prisma/migration-target.ts checks the target combination if the application database is ddpos_test. Verify the role, address and port via current_user, current_database(), inet_server_addr() and inet_server_port(). Verify the Prisma datasource independently with prisma migrate status. Stop on any difference. Verify backup, restore and ledger checks before any migration or destructive test. Use a separate approved process for live operations.

### Phase 6 synthetic LINE only

Leave LINE_SIMULATION_ENABLED=false. No live client, channel or production ingress is configured. The test handler is available only under NODE_ENV=test with orders enabled, loopback ddpos_test, a disposable signing secret and an independent 32-byte hex key. Never reuse a real channel secret. Keep the key stable for the lifetime of the synthetic queue. The test ingress binds loopback TLS, checks the exact raw method and path before normalization, and forwards only POST /api/line/webhook. Do not expose Next, POS, the database, or this fixture publicly. The ephemeral certificate is only trusted by the local test client.

Run npm run test:integration -- tests/integration/line-ingress.test.ts tests/integration/line-webhook.test.ts in the isolated environment. These tests reset data. OpenSSL is required for the disposable TLS certificate. The order format is ORDER 2099-02-01 15:40 CAKE*2,ROLL*1 in Bangkok time. Use SIM-BOT and SIM- prefixed synthetic event and source IDs. A valid webhook response records supported events durably without confirming orders. Each runSimulationTick purges expired records and handles up to 10 inbound and 10 outbound records. The test harness calls it explicitly. No production scheduler exists. Keep the fake provider alive across simulated worker restarts. Never use real data. A rejected or corrupted event requires review, no raw data is retained for recovery.

Check PENDING and SENDING counts without printing payloads, IDs or keys. Recover a stopped worker with the same keys. An abandoned send is eligible after 60 seconds. Reuse the same retry key until 24 hours from the first attempt. Do not create a fresh notice to resolve an uncertain response. FAILED requires review. ACCEPTED confirms simulated API acceptance only. Managers must close outstanding orders. Each tick deletes event IDs after 30 days from receipt, notices after 30 days from enqueue and encrypted destinations seven days after cancellation or completion. Do not retain simulation data in long-lived backups. For rollback disable ingress and workers, preserve queues and keys, and retain the reservation- and valuation-aware application. Reconcile the queues and run cleanup before resuming. While testing shutdown, resume the cleanup tick in isolation or dispose of test data before expiry.
