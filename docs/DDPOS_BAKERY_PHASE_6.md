# Phase 6 simulation and verification

> Current scope update. The owner waived physical iPad testing. AC-11b is optional and NOT RUN. Device blockers below reflect the earlier scope.

Scope is limited to synthetic events in ddpos_test. D-08 and D-09 prohibit external delivery and real customer data. The simulation is off in production regardless of the flag. The existing proxy excludes API routes. Verification and size limits run inside the handler. The isolated TLS test exposes only the exact POST route.

## Provider references

- [LINE signature verification](https://developers.line.biz/en/docs/messaging-api/verify-webhook-signature/) requires HMAC-SHA256 over unchanged bytes before parsing. The handler caps input at 256 KiB and 100 events.
- [Receiving events](https://developers.line.biz/en/docs/messaging-api/receiving-messages/) describes duplicate and reordered delivery. Use a unique event ID, reject stale events, and commit encrypted structured data before acknowledgement. Draft processing locks a single inbox record with SKIP LOCKED and writes the route, order and audit in one transaction. The reserved system identity is inactive, constrained in PostgreSQL and denied POS permissions.
- [Retrying API requests](https://developers.line.biz/en/docs/messaging-api/retrying-api-request/) describes the 24-hour key lifetime and previously accepted requests. The outbox has one UUID per order. A previous READY operation prevents re-enqueue after retention cleanup. The mock models accepted duplicates, transient failures, timeouts and rejected requests. A simulated provider registry lives independently of worker clients. No HTTP delivery occurs.
- [Bot setup](https://developers.line.biz/en/docs/messaging-api/building-bot/) and the [Messaging API reference](https://developers.line.biz/en/reference/messaging-api/) describe trusted HTTPS, credentials and message quota endpoints. Only simulated credentials and configurable quota counters were tested. Live credentials, available quota, CA chain and public routing are NOT RUN and require separate approval.

## Migration incident and recovery

At local HEAD a9a92b9 the CLI used the dotenv MIGRATION_DATABASE_URL instead of the verified application URL during the first Phase 6 migration command. It applied the seven 20261224 migrations to local ddpos_dev on port 5432. The prior backup covered only ddpos_test. The SQL adds schema, checks, order revision trigger and reservation-line backfill. There is no verified pre-change copy or before/after data comparison for ddpos_dev. The owner directed that this database remain as migrated. No reversal or further database work there was performed. A Prisma config guard now rejects mismatched isolated test targets.

The corrected Prisma status reported only 20261224060000 pending on 127.0.0.1 port 57429, database ddpos_test, role bakery_test. The pre-migration restore matched all 39 application and migration tables. The post-migration restore matched 42. The separate rehearsal marker in the restore database was excluded. A later data-only dump and transactional restore inside ddpos_test compared one LineEvent, one LineRoute and one LineNotice in both directions with zero differences before rollback. The bakery, production and order balance scripts returned no discrepancies.

## Verification by criterion

- AC-09a VERIFIED in simulation. Exact byte signature rejection, duplicate and reordered events, a fresh database connection after acknowledgement, bounded recovery and corrupt-envelope rejection were exercised. Confirmed no payment or stock reservation on ingestion.
- AC-09b VERIFIED in simulation. Two competing workers, timeout after acceptance, a new client with shared provider state, lease recovery, pause beyond the retry deadline, renewal and repeated READY, cancellation and retention were exercised. Provider acceptance does not prove end-user delivery.
- AC-10a VERIFIED in simulation. Inactive actor login and POS authorization are denied. Database activation of that identity fails. Disabled simulation returns 404. The local HTTPS test rejects other routes, traversal aliases and methods before dispatch.
- AC-11a VERIFIED for ddpos_test only. See the pre/post and transaction recovery evidence above. Disabling the simulation left eleven pending events available for two later bounded ticks. No live migration or release was authorized.
- BAK-060–063 cover the approved simulation only. The test TLS listener and mock provider are fixtures. There is no production sender or background job. Live D-09 is outside scope. The physical iPad gate remains BLOCKED independently.

> Current scope update. The owner waived physical iPad testing. AC-11b is optional and NOT RUN. Device blockers below reflect the earlier scope.

## Final regression checkpoint, 2026-12-24

The source was checked on main at a9a92b9 plus the uncommitted worktree. PostgreSQL 18 used synthetic data on ddpos_test only after the recorded incident. The browser build used the isolated dependency-check copy.

| Command or check | Result |
|---|---|
| npm test | 127/127 across 17 files including the migration target guard |
| npm run test:integration | 185/185 across 25 files |
| npm run test:integration -- tests/integration/line-webhook.test.ts tests/integration/line-ingress.test.ts tests/integration/reports.test.ts | 15/15 after the final coverage check against the original sale instant and bounded queue work |
| npm run lint and npx tsc --noEmit --incremental false | Passed |
| npx prisma validate and npx prisma migrate status | Valid, all 16 migrations applied in the lab |
| npm run build and npm audit | Passed, zero reported vulnerabilities |
| npm run test:e2e with all four bakery flags enabled | 16 passed, one mutually exclusive recovery scenario skipped. The original status table is checked after opening its disclosure. |
| npm run test:e2e -- orders.spec.ts -g "manager can inspect" with reservation flag off | 1/1 passed |
| E2E_TABLET_WEBKIT=true npm run test:e2e with PLAYWRIGHT_BROWSERS_PATH set to the local lab browser cache | 1/1 passed including touch and lost-response replay. Chromium covers A4 output. |
| psql -X -v ON_ERROR_STOP=1 -f scripts/check-…-balances.sql for bakery, production and order | All three returned zero discrepancies after browser tests. |

The PostgreSQL driver warned about concurrent queries on one client before a future major release. Next reported multiple lockfiles in the nested test copy. Neither failed a check. No physical iPad was available. Keep AC-11b open. No commit, push, deployment or production migration was performed.

## PostgreSQL driver follow-up, 2026-12-24

The earlier driver warning was reproduced on ddpos_test. A local diagnostic counted queue overlaps by table name only. The shift, conversion and checkout suites passed 19 tests but emitted three driver warnings. Serializing drawer reads alone left three warnings. The remaining overlapping relation reads were SaleItem, Payment and SaleDiscount, and the two Product references and User on a conversion.

- modules/shifts/service.ts reads sales, confirmed refunds and cash movements in sequence. tests/unit/shift-drawer.test.ts rejected the previous overlap and now verifies the exact drawer result.
- modules/sales/service.ts and modules/sales/queries.ts read receipt parts in sequence on the transaction client after the replay check or the single-void update. Original receipt and cost snapshots remain authoritative.
- modules/inventory/conversion.ts reads the actor separately on the same transaction when creating or replaying a conversion. The rule and operator identity remain unchanged.

The rebuilt application passed TypeScript, lint and build. npm test passed 128/128. npm run test:integration passed 185/185 across 25 files with zero occurrences of the driver warning and no additional queue observations from the diagnostic. This verifies the installed driver and the exercised paths only. The diagnostic ran outside the repository and did not change the driver or suppress warnings.

The subsequent Chromium run exposed a separate order-detail query that fetched order lines, reservations and the sale concurrently. modules/orders/queries.ts now reads them separately within the existing repeatable-read transaction and filters sale visibility in the database. tests/integration/orders.test.ts verifies receipt access by the operator, another cashier and the manager after void. The two order and locking suites passed 27/27 after that final change. TypeScript, lint, build and git diff --check passed.

The final browser run passed 16 Chromium cases with the recovery case skipped in normal mode, then that case passed separately with reservations disabled. WebKit tablet emulation passed 1/1. None of those runs emitted the PostgreSQL query warning. All three balance scripts returned zero discrepancies. AC-11b remains BLOCKED pending physical Safari testing.
