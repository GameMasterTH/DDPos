# Bakery verification after final review

2026-12-24 · Local worktree on main at `a9a92b9` · [Spec 1.1](DDPOS_BAKERY_SPEC.md) · [Plan 1.1](DDPOS_BAKERY_IMPLEMENTATION_PLAN.md)

## Review findings and regression coverage

| Finding | Correction | Reproduction and check |
|---|---|---|
| CR-01 | [Preflight](../tests/verify-database.ts) runs before each integration file and at Playwright global setup. The test runner checks the local URL and queries the database identity before fixtures. | [17 target cases](../tests/unit/database-target.test.ts) cover database, role, address, port and query restrictions. Running checkout alone with a deliberately wrong database name failed at setup with zero tests collected. |
| CR-02 | [LINE simulation](../lib/server/env.ts) and test setup share the same URL rule. Only an empty query or `?schema=public` is accepted. The Actions bridge exception requires the CI role and port. | The LINE suite failed at collection with the CI query before the fix. LINE webhook and pickup suites then passed 21/21 on local PostgreSQL with that query. GitHub Actions itself was not invoked. |
| CR-03 | [Restore script](../scripts/restore-postgres.ps1) pins the recovery target, checks the connected identity and requires a single transaction with exit on error. | A deliberately wrong URL was rejected before connecting. A truncated custom archive failed during restore on a disposable table in ddpos_test. All 5,001 rows including the later marker survived. The valid archive restored 5,000 original rows without that marker. The separate ddpos_restore_verify target was outside authorization. |
| SPEC-01 | [Receipt posting](../modules/suppliers/service.ts) transfers the exact line total. Old unit costs continue to work. Matching retries compare the requesting actor, receipt details, quantities and exact costs. | [Purchase cases](../tests/integration/sale-cost.test.ts) cover one line, multiple lines, mixed inputs, different legacy unit prices, explicit zero and missing cost. Three withdrawals of 3,333, 3,334 and 3,333 satang exhaust 10,000 satang. [Receipt retries](../tests/integration/receiving.test.ts) reject a changed cost. |
| SPEC-02 | [Order validation](../modules/orders/reservation.ts) retains physical locks and configuration checks. Pricing runs only for a fresh quote or POS checkout. | [Order regression](../tests/integration/orders.test.ts) rejects a fresh over-limit price but still allocates and fulfills the valid 4,800 satang quote. |
| SPEC-03 | [Demo seed](../prisma/seed.demo.ts) takes the activation lock and refuses post-cutover writes. The balance check detects missing physical valuations. | [Catalog tests](../tests/integration/catalog-safety.test.ts) reproduced an unwanted insert and an undetected missing valuation before correction. |
| SPEC-04 | [Manual adjustments](../modules/inventory/service.ts) prefix notes. [Reconciliation](../scripts/check-production-balances.sql) requires a linked sale for sale movement totals. | A manual note of SALE and an old unprefixed adjustment no longer produce a false discrepancy. |

## Isolated environment and recovery

The PostgreSQL 18.6 instance listened on loopback port 57429. The identity check returned ddpos_test and the non-superuser bakery_test. Each runner used explicit matching test, application and migration URLs. The earlier development database incident remains recorded in [Phase 6](DDPOS_BAKERY_PHASE_6.md). This round did not connect to ddpos_dev.

The pre-change custom archive restored 42 tables inside a rolled-back transaction. Prisma reported only [migration 20261224070000](../prisma/migrations/20261224070000_exact_stock_receipt_cost/migration.sql) pending. It adds a nullable BIGINT and a check constraint to StockReceiptItem. Legacy rows retain their unit cost. No historical COGS is inferred. Follow the [runbook](OPERATIONS_RUNBOOK.md) for cutover and rollback limits.

The first full regression exposed an activated valuation fixture leaking out of the new catalog tests. Ten lock cases and five order cases failed. The catalog suite now clears its fixture in teardown. Separate integration and browser runs use one database sequentially.

The final integration run passed 194/194 across 26 files, including 10 stock locking cases and 14 pickup order cases. Unit tests passed 152/152 across 20 files. ESLint, TypeScript without incremental cache, Prisma validation, migration status (17 applied), production build and git diff --check passed. SHA-256 comparisons found no differences across 154 changed or new application, configuration, test and Prisma files in the isolated build copy.

Rehearsing the new migration inside a rollback against the pre-change archive preserved a synthetic legacy receipt line at 3 × 3,333 satang with a null total, one historical sale item and two movements. The database rejected a second simultaneous cost basis.

## Acceptance evidence by phase

| Phase | Criteria | Status and evidence |
|---|---|---|
| 0 · BAK-001–006 | AC-01 | VERIFIED. [Six repairs](DDPOS_BAKERY_PHASE_0.md) and [stock lock tests](../tests/integration/stock-locks.test.ts) cover void eligibility and both contention orders. |
| 1 · BAK-010–012 | AC-01, AC-10a | VERIFIED for automated browser scope. [Navigation, permission and POS evidence](DDPOS_BAKERY_PHASE_1_2.md). AC-11b NOT RUN by owner decision. |
| 2 · BAK-020–024 | AC-02a, AC-03a, AC-10a | VERIFIED. [Receiving and revisions](DDPOS_BAKERY_PHASE_1_2.md) cover matching and changed retries, lots and immutable revisions. |
| 3 · BAK-030–034 | AC-02b, AC-03b, AC-04, AC-08b, AC-10a | VERIFIED. [Production](../tests/integration/production.test.ts) covers competing starts, lot return limits, historical recipes, yield 28 of 30, zero yield and residual cost. [Cutover evidence](DDPOS_BAKERY_PHASE_3.md). |
| 4 · BAK-040–046 | AC-01, AC-05, AC-06, AC-07a/b, AC-08b, AC-10a | VERIFIED. [Orders](DDPOS_BAKERY_PHASE_4.md) and [concurrency tests](../tests/integration/order-locks.test.ts) cover full allocations, changed quotes, cancellation, atomic fulfillment, retry, void and shift close. |
| 5 · BAK-050–053 | AC-08a/b, AC-10a | VERIFIED. [Reports](DDPOS_BAKERY_PHASE_5.md) cover Bangkok day boundaries, drawer attribution, partial coverage, CSV and permissions. Exact receiving and snapshot regression evidence above. |
| 6 · BAK-060–063 | AC-09a/b, AC-10a | VERIFIED for [synthetic LINE](DDPOS_BAKERY_PHASE_6.md). Live delivery NOT RUN. |
| 7 · BAK-070–073 | AC-10b | NOT RUN. Optional AI experiment awaits separate D-10 approval. |

## Commands and evidence

All PostgreSQL URLs in the runner process pointed to the identity verified above with `?schema=public`. No development environment values were used for the target. Browser and build checks used a separate working copy with the same source and lockfile. The nested lab emitted a multiple-lockfile workspace warning during the Next.js build.

| Command | Result |
|---|---|
| `npm run db:generate`, `npx prisma migrate status`, `npm run db:migrate:deploy`, `npx prisma validate`, `npx prisma migrate status` | Generated Prisma 7.10.1. One pending migration applied to ddpos_test, schema valid and history current. |
| `npm run test:integration -- tests/integration/line-webhook.test.ts tests/integration/orders.test.ts` | 21 passed. |
| `npm run test:integration -- tests/integration/catalog-safety.test.ts tests/integration/sale-cost.test.ts tests/integration/receiving.test.ts tests/integration/valuation.test.ts` | 29 passed. |
| `npm run test:integration` | Final 194 passed. Includes changed-cost retry and teardown fixes. |
| `npm test`, `npm run lint`, `npx tsc --noEmit --incremental false`, `npm run build`, `git diff --check` | 152 unit tests passed. Other commands exited zero. |
| `npm run test:e2e` | Chromium passed 16 cases with BAKERY_INGREDIENTS_ENABLED, BAKERY_PRODUCTION_ENABLED, BAKERY_ORDERS_ENABLED and BAKERY_RESERVATIONS_ENABLED true. One recovery-only case skipped in this mode. |
| `npm run test:e2e -- orders.spec.ts -g "manager can inspect"` | 1 passed with BAKERY_RESERVATIONS_ENABLED=false. The manager could inspect and release an existing hold. |
| `npm run test:e2e` with E2E_TABLET_WEBKIT=true and all four bakery flags true | 1 passed with the isolated WebKit browser cache. Lost-response retry succeeded under tablet emulation. |

After Chromium, `pg_dump -Fc` and `pg_restore --clean --if-exists --no-owner --no-acl -f` produced the recovery SQL. Running it between BEGIN and ROLLBACK using `psql -X -qAt -v ON_ERROR_STOP=1` matched sorted row hashes and counts for all 42 public tables. The snapshot included two receipts, two lines, two stock movements and 17 migration entries. The three-unit line held 10,000 satang. The historical sale was verified in the separate upgrade rehearsal. Running `psql -X -qAt -v ON_ERROR_STOP=1 -f` separately on scripts/check-bakery-balances.sql, scripts/check-production-balances.sql and scripts/check-order-balances.sql returned zero discrepancies.

**AC-11a VERIFIED for the isolated environment.** Repeating recovery after WebKit matched 42 tables including one sale item and two movements. All three reconciliation scripts again returned zero discrepancies. The cluster was stopped after all checks. The feature rollback preserves the ability to resolve existing reservations and requires valuation-aware stock writes. See the [order recovery evidence](DDPOS_BAKERY_PHASE_4.md) and [runbook](OPERATIONS_RUNBOOK.md).

The development gates for Phases 0–6 passed within the approved scope. The hosted CI run, production migration, live opening valuation, external LINE and live recovery are NOT RUN. D-01 through D-09 cover the local workflows. A live cutover still needs the manager's count and valuation, effective time, operational backup and explicit approval. No commit, push or release is authorized.
