# DDPos Bakery verification, Phases 1 and 2

> Current scope update. The owner waived physical iPad testing. AC-11b is optional and NOT RUN. Device blockers below reflect the earlier scope.

## Phase 1

BAK-010 and BAK-012 VERIFIED on the existing shell. Bottom navigation permissions remain unchanged. A follow-up print regression required resetting the dialog offset under print media. After rebuilding the local test archive to restore missing generated module links, npm run test:e2e -- app-shell pos-workflow passed 8/8 on Chromium. AC-01 and AC-10a cover the existing manager and cashier navigation, login rejection and retry, shift, checkout, and receipt flows. New checks include both 820×1180 and 1180×820 in the menu and while the cash dialog is open after mobile cart checkout.

BAK-011 automated checks VERIFIED. AC-11b BLOCKED without a physical iPad. Record device model, iPadOS and Safari versions, portrait and landscape, keyboard visibility, touch and scroll access, pending/error/retry, cart and dialogs, and the default A4 receipt preview before accepting the device workflow.

## Phase 2

BAK-020 VERIFIED on PostgreSQL 18, loopback only, disposable bakery_test role. D-01 uses NUMERIC(18,3) up to 999999999999999.999 g or ml and up to 999999999999999 whole pieces. Exact string validation precedes SQL. Cost per line is 0–2,000,000,000 satang within the existing currency limit. Ingredient aggregate value uses signed BIGINT with overflow rejection. Each opening or received line has one internal lot. Labelled expiry is a date and supplier lot is optional. Receipt lines preserve original quantities and values. Composite references prevent mixing ingredients across lots and movements. An append-only trigger protects the ledger.

Before migration, scripts/backup-postgres.ps1 and scripts/restore-postgres.ps1 reproduced the nine-migration fixture in ddpos_restore_verify. Prisma migrate deploy applied 10/10 migrations from empty on ddpos_p2_empty and migrate diff against the schema returned empty. Rehearsed the upgrade from nine migrations on ddpos_test and on a second restored copy ddpos_p2_history with an additional bundle and draft stock receipt. Compared counts and digests of sorted complete rows before and after. All matched on the second copy (5 products, 3 sales, 4 sale items, 3 payments, 9 inventory movements, 1 component, 1 receipt and 1 receipt line). Before switching builds, the Phase 0 application with the old generated client passed the healthcheck, RBAC, checkout and reprint E2E on the expanded schema (1/1).

BAK-022 VERIFIED with npm run test:integration -- tests/integration/recipes.test.ts (9/9) and recipe unit tests (22/22). Lock the physical Product before sorted Ingredient rows. Check previousVersion before retiring the old active marker and inserting the new revision and audit in one transaction. Scaling reports unrepresentable quantities for review without rounding. Historical production pinning remains AC-03b in Phase 3.

> Current scope update. The owner waived physical iPad testing. AC-11b is optional and NOT RUN. Device blockers below reflect the earlier scope.

## Transaction and permission evidence

AC-02a VERIFIED. The integration cases in tests/integration/ingredients.test.ts cover normalized draft replay, altered draft content, observed posting contention, wrong receipt under the same key, competing openings, cancellation, invalid whole pieces, final-balance overflow, deactivated stock, and cashier denial. The initial reconciliation query missed a changed receipt cost when the lot, movement and aggregate still matched. A regression test reproduced the false positive. The corrected repeatable-read query also checks receipt state, received line count, opening/receipt reason, posting actor, source quantity and satang. Raw checks exercise the movement trigger, lot reference and balance constraints.

AC-03a VERIFIED. The strengthened two-manager test observes both PostgreSQL sessions blocked behind the Product lock before release. One manager publishes version 2, the other gets a conflict and no publication audit. A separate barrier exercises eligibility after waiting on an Ingredient writer.

AC-10a VERIFIED for the delivered scope. Manager actions check the authenticated permission and server switch. Service functions recheck role access. Unit tests exercise direct actions under mocked authentication. Chromium covers cashier route denial, manager access and hidden routes when disabled. Cross-operator replay, LINE permissions and future exports belong to their own phases.

BAK-024 updates each existing integration and E2E reset that truncates master data. Truncating Ingredient with the existing CASCADE resets its dependent rows, while User and Product reset the headers and recipe versions. Synthetic header-search and POS fixtures now insert opening movements with products. A first post-expansion restore had identical source and restored data but two search fixture products with 5 on hand each and no opening movements. After correcting fixture creation and recreating test data, the four balance checks returned zero mismatches.

## Independent Phase 4 preparation

BAK-042 and BAK-043 remain open. The walk-in checkout wrapper now shares validation, fingerprinting and posting with checkoutSaleInTransaction. A test fails the enclosing transaction after payment, proves rollback of payment, sale lines, movements, balance and audit, and verifies a successful retry. No order or fulfillment endpoint exists yet. Dashboard physical alerts and receiving reorder now exclude virtual bundles before counting and limiting. A test with 101 virtual SKUs previously hid the two physical candidates. No reservation balance is implied by this change.

## Phase 2 exit

| Acceptance | Status | Evidence |
|---|---|---|
| AC-02a / BAK-021 | VERIFIED | 11 receipt and reconciliation integration cases including raw database controls and source drift. |
| AC-03a / BAK-022 | VERIFIED | 9 integration cases including observed contention and revision preservation. |
| AC-10a / BAK-023 | VERIFIED | Role matrix, action guards, enabled and disabled route tests. |
| AC-11a / BAK-020, BAK-024 | VERIFIED | Empty and restored upgrades, historical comparison, previous app rehearsal, expanded restore and read-only checks. |
| AC-11b | BLOCKED | Physical iPad Safari remains unavailable. |

Full npm run test:integration passed 112/112 across 17 files after the final reconciliation and checkout changes. npm run lint, npx tsc --noEmit --incremental false and npm run build passed. With BAKERY_INGREDIENTS_ENABLED=false, npm run test:e2e passed all 10 applicable Chromium tests and skipped the gated workflow. With the flag true, npm run test:e2e -- app-shell passed 4/4 including entering an opening, confirming a lot, scaling and reading a previous recipe after publishing version 2.

The 2026-12-24 15:35:17 isolated backup restored to ddpos_restore_verify. Compared 16 tables by count and sorted full-row digest including the receipt, lot, movement, both revision records, lines, and 28 audit events. All matched. The six queries in scripts/check-bakery-balances.sql returned no rows. Restored versions 1 (inactive) and 2 (active) retained 180.125 and 195.000 g respectively for 30 units. The browser fixture uses a synthetic search-only sale. The separate populated checkout and upgrade rehearsals provide historical payment and receipt evidence. Rollback retains additive tables with the switch off. Follow the [runbook](OPERATIONS_RUNBOOK.md) for the last reconciled recovery point and later writes.

## Remaining gates

| Scope | Status | Dependency |
|---|---|---|
| BAK-030–034, AC-02b, AC-03b, AC-04 | BLOCKED | D-02 actual consumption, correction, return, loss and costing policy. D-07 rollout must be selected before sale of production output. |
| BAK-040–046, AC-05, AC-06, AC-07a and AC-07b | BLOCKED | D-03 timing, partial holds and late pickup, D-04 quote validity and changed configuration, D-06 manager shift. D-05 and the Phase 4 scope of D-08 are recorded. Stock preparation alone cannot authorize orders. |
| BAK-050–053, AC-08a and AC-08b | NOT RUN | Integrated reporting needs production and orders. Snapshot activation needs D-07 and opening reconciliation. Keep legacy COGS unknown. |
| BAK-060–063, AC-09a and AC-09b | NOT RUN | Order draft and ready workflows, D-08 for any retained LINE identifier and D-09 for ingress, account, quotas and notification launch. |
| BAK-070 onwards, AC-10b | NOT RUN | Optional experiment outside current authorization. No real customer data for AI. |

D-03 illustration for decision review. A cash pickup order for ten brownies is due tomorrow at 15:00 with six units on hand and no other holds. Full allocation leaves six available until staff can reserve ten. Selling two now requires making six more. Partial allocation can reserve the six immediately and leaves four to make and zero available for walk-ins. With either approach, allocating alone creates no sale, payment or physical movement. Quote expiry and release of the physical hold are separate decisions.

## Final regression checkpoint

A clean npm ci with the Prisma-scoped override passed generation, build, 112/112 integration tests and 11/11 Chromium cases with the feature enabled in the isolated test process. The later BAK-043 cart change passes physical component requirements from both POS reads to cart entry, SKU scanning, increment controls and refresh. Two new client tests cover direct plus bundle demand and stock recovery. Final npm run test passed 89/89, npm run lint and npx tsc --noEmit --incremental false exited 0, npm run build passed, the affected integration suites (promotions, products-inventory, stock-locks, checkout) passed 33/33 and npm run test:e2e passed 11/11. The six read-only checks returned no rows against both final test and restored data. The pg client still emits a deprecation warning about overlapping queries on one connection. Recheck before upgrading to pg 9.

## Tablet and A4 follow-up

The earlier reprint test checked the A4 attribute but switched to 58 mm before emulating print. The added tablet test starts with two units at 120 baht, opens the cart by touch in portrait, enters 150 baht and rotates to landscape. It checks the confirm target, forwards payment to the real isolated application, observes disabled controls and one committed payment, then drops the response. A matching retry must return a receipt with one Sale, Payment, sale movement and completion audit, leaving one unit.

The first Chromium PDF contained two A4 pages for one line. Print emulation measured the receipt origin at x=16, y=390 and height 661 CSS pixels. Resetting the dialog margin, inset and width under print media moved the origin to zero and removed the extra page in the isolated reproduction. The regression checks the PDF page count and A4 media box with CSS page size preferred. This covers a single short receipt. Longer receipts may legitimately span pages.

WebKit on plain HTTP localhost returned to login when running the production build. Production uses a Secure session cookie in lib/server/auth.ts. The opt-in local WebKit project runs next dev on loopback and uses the iPad Pro 11 device profile. The default Chromium suite continues to run next start. Production session settings remain unchanged. HTTPS on a physical iPad still needs AC-11b evidence.

Final follow-up results on 2026-12-24. npm run test:e2e with the bakery flag enabled passed 12/12 on the rebuilt Chromium production bundle, including the one-page A4 PDF and lost-response replay. E2E_TABLET_WEBKIT=true npm run test:e2e passed the single opt-in tablet case on the local development server. TypeScript, ESLint, build and all six post-test balance queries passed. AC-11b remains BLOCKED until the [physical device checks](OPERATIONS_RUNBOOK.md) are completed.
