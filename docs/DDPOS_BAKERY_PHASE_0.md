# DDPos Bakery Phase 0 evidence

2026-12-23 · Baseline `a9a92b9dc8f956b49d7e9cc703d7ee8f183b96ad` · [Spec v1.1](DDPOS_BAKERY_SPEC.md) · [Plan](DDPOS_BAKERY_IMPLEMENTATION_PLAN.md)

## BAK-001 and BAK-002

Local main, remote main checked via git ls-remote, and both document baselines matched. The two v1.1 documents were untracked on entry. AGENTS.md and CLAUDE.md apply at the root. Installed Next.js guidance places authorization inside each action, with proxy handling optimistic checks. The current self-hosted PostgreSQL 18 schema has 21 models, 7 enums and nine migrations. Keep Prisma client, CLI and adapter-pg pinned together at 7.10.1 as required by CI. The existing release gate references an older revision. Use the results below for this baseline.

## BAK-003 inventory and locking matrix at baseline

Line numbers refer to the baseline. Paths below are relative to the repository root. The two independent reviews agreed on the reclassification risks. All quantity guards currently use on-hand stock.

| Operation | Source | Lock or read behavior and impact |
|---|---|---|
| Walk-in | modules/sales/service.ts 358,394,512,601 | Shift, cart Product IDs in SQL order, then physical decrements sorted in JS. Extra components enter the lock set late. Component eligibility is read before those updates. |
| Refund | modules/sales/queries.ts 272,304,345,376 | Actor Shift, conditional Sale transition, then snapshot Product IDs. Restores without checking current SKU type. |
| Adjustment | modules/inventory/service.ts 52,69,88 | Reads type before acquiring the write lock. Negative delta checks quantity. Positive delta writes by ID. |
| Conversion | modules/inventory/conversion.ts 461,474,493 | Reads rule and both SKU types first. Updates source and target in JS ID order. Source checks quantity. Target increment can use stale eligibility. |
| Receiving | modules/suppliers/service.ts 375,466,476,492,558 | Physical check at draft time. Conditional receipt transition then sorted increments by ID. Cancel changes only receipt state. |
| Product and seed | modules/products/service.ts 284,373,451 and prisma/seed.demo.ts 88 | New products have opening movements. Edits and activation write metadata. Demo seed creates missing products with opening stock. |
| Bundle configuration | modules/promotions/service.ts 357,371,393,402,414 | Locks parent and proposed components in database order. Requires zero parent stock on reclassification. Old-only components are outside that lock set. |
| Drawer | modules/shifts/service.ts 134,378,491 | Cash operations and close lock Shift. Totals read sales and refund attribution. |
| POS list, lookup and refresh | modules/products/service.ts 177,195,225 and components/pos/PosClient.tsx 128,568 | Physical on-hand or minimum component capacity. Refresh clamps each SKU separately. Shared component demand must be aggregated at the write. |
| Inventory, setup and ledger | modules/products/service.ts 122, modules/promotions/service.ts 466, modules/inventory/service.ts 152 | Raw quantity, component quantities and historical movements serve different views. Keep physical and sellable amounts distinct. |
| Dashboard and reorder | modules/sales/queries.ts 493, modules/suppliers/service.ts 614, components/receiving/ReceivingClient.tsx 87 | Low-stock SQL includes virtual zero quantities. Reorder filters bundles in the UI after limiting rows. |
| Search and reporting | lib/server/global-search.ts 17, modules/reports/service.ts 220,269,412 | Search returns metadata. Sales and CSV use historical totals. Current category joins can change grouping. |

For BAK-043, validate the full physical and virtual Product set in one database ordering, recheck expansion, type and eligibility under lock, and retry changed expansions as a whole. Include receipt and conversion-rule dependencies in the ordering review. Shift then Sale then Product agrees with existing void behavior. Order rows do not exist yet, so the proposed insertion of Order before Product needs integration evidence when that model exists.

## BAK-006 controlled baseline probes

On the separate ddpos_probe database, exercise the actual service functions with synthetic manager and product records. For each race, hold the physical zero-stock Product row with FOR UPDATE on a dedicated connection. Start the first operation, observe a blocked backend via pg_blocking_pids, then start the second and observe two blocked backends. Clear the statistics snapshot between polls. Release the barrier and read the committed row. The first two trial runs timed out observing the barrier. Only the completed run below establishes ordering.

| Sequence | Observed result | Assessment |
|---|---|---|
| Sell the only unit, convert the SKU to a bundle, void the physical sale | Virtual with quantity 1 | Fails zero-stock invariant |
| Draft receipt, bundle wins before posting 2 | Both commit, virtual with quantity 2 | Fails |
| Receipt posts 2 first | Reclassification conflicts, physical with quantity 2 | Expected |
| Bundle wins before positive adjustment of 2 | Both commit, virtual with quantity 2 | Fails |
| Adjustment of 2 wins first | Reclassification conflicts, physical with quantity 2 | Expected |
| Sell a bundle using the last unit of a component, replace that component, reclassify it as a bundle, then void the old sale | Former component is virtual with quantity 1 and ledger sum 1 | Fails |
| Bundle wins before conversion of one source unit to eight target units | Both operations commit. Virtual target balance and ledger are 8, physical source drops from 2 to 1 | Fails |
| Conversion wins before bundle configuration | Reclassification conflicts. Physical target balance and ledger are 8, source is 1 | Expected |

**Component eligibility race.** In a separate transaction, update the component to inactive and hold the row. Start a bundle checkout and confirm through pg_blocking_pids that it waits on that transaction. Commit deactivation. Checkout completed and SQL showed an inactive component with stock 4 from 5, movement -1, and payment 100 satang. A subsequent checkout with a fresh request ID returned CONFLICT. The current cart-only lock set permits this interleaving. Include this case when verifying the full lock set and eligibility recheck.

### Repair and independent verification

The shared lock helper in `modules/inventory/locks.ts` locks the complete Product set in database ID order with FOR NO KEY UPDATE. This serializes quantity and type changes while allowing foreign key checks. Checkout discovers components, locks the combined set after the applicable shift, then reads membership and eligibility again. Expansion outside the locked set restarts the whole transaction within the existing retry bound. Receiving, adjustment, conversion and void validate physical type after locking. A conflicting void rolls back its Sale transition and refund fields.

Reclassification checks negative InventoryMovement entries linked to COMPLETED sales under the Product lock, including historical component debits. The check covers both legacy POS_SALE and current SALE reason strings. The operator can use another bundle SKU while a return is possible. Existing data requires separate reconciliation before any correction.

The new `tests/integration/stock-locks.test.ts` ran against an archived copy of the original HEAD, where the six reported scenarios failed and the four reverse-order controls passed. On the repaired implementation all ten passed. The test observes blocked PostgreSQL backends by application name, checks final balances against movements and checks rejection side effects. The receiving E2E fixture now records its opening movement atomically with Product creation.

## BAK-004 baseline and recovery

The isolated lab used a fresh PostgreSQL 18 cluster on 127.0.0.1 port 57429. The non-superuser bakery_test owned ddpos_test and ddpos_restore_verify. The lab used a git archive of the recorded HEAD and a dedicated environment file. Before migrations, both repository scripts completed a marker round trip, verified by reading value 4271 from the restore database. The existing Prisma CLI applied the nine migrations to ddpos_test. A second check counted nine finished rows in _prisma_migrations. The probes used their own ddpos_probe database with the baseline SQL migrations.

| Check | Status | Evidence |
|---|---|---|
| Installation and generation | VERIFIED | npm ci and npm run db:generate exited 0 in the lab. npm refreshed a corrupted cache entry. |
| Static gates and build | VERIFIED | npm run lint, npx tsc --noEmit and npm run build exited 0. |
| Unit | VERIFIED | npm run test passed 50/50 across 11 files. |
| Integration | VERIFIED | First run passed 79/81 with a 10-second shift setup hook timeout followed by a StoreSettings key conflict. Full retry in the clean copy passed 81/81 across 14 files. The original timeout cause remains unresolved. |
| Dependency audit at baseline | BLOCKED | npm audit and npm audit --omit=dev exited 1 with two high entries in the Prisma/mysql2 tree. The configured application uses pg. Review [GHSA-f763-mv98-7rv9](https://github.com/advisories/GHSA-f763-mv98-7rv9) and a compatible remediation before release. The suggested forced Prisma major upgrade conflicts with the CI pin. |
| Chromium E2E | VERIFIED | First attempt passed 9/10 with a login URL timeout at tests/e2e/product-images.spec.ts:39. The complete retry passed 10/10 in 45 seconds. Root cause of the timeout remains open. |
| Populated backup and restore | VERIFIED | Both repository scripts succeeded. With a checkout fixture plus completed and voided synthetic sales, all five recovery queries returned zero rows. Sorted row content and counts matched across Sale (3), SaleItem (4), Payment (3), InventoryMovement (9), Product (4), AuditLog (8), and migration history (9). |

The earlier post-E2E restore reproduced one stock mismatch present in its source. The receiving fixture at tests/e2e/receiving.spec.ts:20 inserts opening stock 2 without an opening movement. After posting 3 the balance is 5 and the ledger is 3. Use a ledger-backed fixture in future regression work. The clean restore above started from a fresh checkout test fixture. No store data was used.

### Historical upgrade and recovery drill

In ddpos_legacy, apply the original core SQL migration and insert two physical products with distinct labels `Cake` and `cake`, a store and item snapshot, an opening movement, a sale movement, invoice INV-OLD and its cash payment. Take a custom-format dump, then apply the eight remaining repository migrations in order with SQL errors fatal. The category join preserved both case-sensitive labels. Sale header, fallback line net, and payment each remained 100 satang with 20 satang change. Both snapshot names matched the fixture. All five recovery queries returned zero rows.

Restore the pre-upgrade dump into a separate empty ddpos_preupgrade database in one transaction. Verified the old category column, balance 1, invoice identity, and header, line and payment totals of 100 satang. The Category migration drops the legacy column. Rehearse the matching application version and reconcile any post-backup writes before promoting a recovery database. This drill covered database recovery only.

### Acceptance register at Phase 0 exit

For subsequent Phase 1 and 2 evidence, including AC-11a and AC-11b, see [the follow-up verification](DDPOS_BAKERY_PHASE_1_2.md).

| Criteria | Status | Evidence or dependency |
|---|---|---|
| AC-01 | VERIFIED | Baseline failed six cases. After repair unit 50/50, integration 91/91 including 10 lock cases, build and Chromium 10/10 passed. After E2E, grouping physical products by ID yielded zero mismatches between stockQty and the sum of movement deltas. |
| AC-02a, AC-02b, AC-03a, AC-03b, AC-04 | NOT RUN | Ingredient and production contracts await implementation. |
| AC-05, AC-06, AC-07a, AC-07b | NOT RUN | The order and reservation models and transaction integration are pending. |
| AC-08a, AC-08b | NOT RUN | Existing report tests cover baseline sales. Bakery demand, cutover and cost coverage remain pending. |
| AC-09a, AC-09b, AC-10a, AC-10b | NOT RUN | Bakery permissions, LINE and optional AI entry points remain pending. |
| AC-11a | BLOCKED | Existing migrations, synthetic legacy upgrade and database restore verified. Bakery migrations and application rollback still require evidence. |
| AC-11b | UNAVAILABLE | No physical iPad Safari evidence in this environment. Chromium results cover browser automation only. |

## BAK-005 migration and regression plan

| Step | Proposed change and proof required before proceeding |
|---|---|
| Baseline repair | First capture the six failures as permanent integration cases. Use independent connections and observed blocking for both race orders. Assert that a failed operation leaves stock, movements, receipt state, sale status, payment and audit consistent. Verify successful historical voids return the snapshot quantities once. Repeat AC-01 with mixed direct and bundle carts and concurrent shift close. |
| Existing data | Before any new constraint, run the physical ledger and virtual balance queries in [Database Operations §4.3](DATABASE_OPERATIONS.md#43-physical-stock-ledger--virtual-bundle-invariant). Review each discrepancy with its source movement. Require explicit disposition for existing records. Keep the original audit and receipt history. |
| Phase 1 | No schema change planned. Run navigation and POS E2E with both roles, then record actual iPad model, Safari version, both orientations and A4 preview results. A UI rollback uses the previously verified application build on the same schema. |
| Phase 2 expansion | After D-01, add the ingredient master, receipt header and lines, movement ledger, and recipe revisions. Reference existing Supplier and Product IDs. Rehearse against both a blank database and a restored baseline containing sales and bundles. Verify foreign keys, uniqueness, precision limits, cancellation and concurrent replay before recording opening quantities. |
| Phase 2 switch | Reconcile each approved opening quantity and value to its source movement. Compare historical sale, payment, product balance and receipt snapshots with the pre-migration copy. Check manager access and cashier denial through direct actions. Enable ingredient writes only after AC-02a, AC-03a, AC-10a and the applicable AC-11a checks pass. |
| Phase 2 recovery | Stop ingredient writes, retain the expanded tables and reconcile all posted receipts. Rehearse the previous build against the expanded schema and confirm checkout and reprints still work. Restore a separate copy and repeat reconciliation if application rollback alone cannot recover service. Record elapsed time and any writes after the recovery point. |

## BAK-005 owner options

Spec §8 records owner decisions. D-01 was approved on 2026-12-23 with 0.001 g/ml precision, whole pieces, total receiving cost, measured opening quantity and actual value, internal lots at receipt, labelled supplier lot and expiry where present, and lot links to production. The alternatives below document the original options.

| Decision | Recommended starting point | Alternative and impact |
|---|---|---|
| D-01 | g/ml/pieces with per-ingredient precision, exact subunits or fixed decimals, measured opening stock and cost, receipt total cost, supplier lot and expiry when supplied | Aggregate-only stock simplifies receiving but removes lot-level recall and expiry tracing. Assess before schema approval. |
| D-02 | Record actual quantities at start and separately audit additional use, returns, waste and zero-yield loss | Planned usage with completion corrections reduces entry at start but delays reconciliation. |
| D-03 | Cash at pickup, unallocated future demand, full allocation once available, readiness only after full allocation, staff-reviewed expiry | Partial holds improve allocation flexibility but require remainder tracking and an expiry policy. |
| D-04 | Recalculate at pickup with explicit staff confirmation of changes and preserve allocated bundle composition | Honor a time-limited quote with versioned prices, promotions and approved expiry behavior. |
| D-05 | Manager reviews no-shows, cancellations, cash refunds and physical return eligibility. Keep fulfilled records linked to the original sale. | Reopening requires explicit replacement-order linkage and reallocation rules to avoid a second sale on the same order. |
| D-06 | Start with manager fulfillment and authenticated matching replay. Require an open cashier shift if cashier fulfillment is enabled. | Delegated cashier pickup needs explicit permission, operator handoff, and receipt access rules. |
| D-07 | Start snapshots with the first production sale after a reconciled opening valuation. Use weighted average, carry residual value until stock is exhausted and retain component costs for reversals. | Later activation allows earlier operational use but leaves earlier margins unknown. Choose covered SKUs, cost scope and effective instant. |
| D-08 | Retain minimum pickup contact with restricted access, an owner-defined deletion deadline and synthetic AI data | Retaining customer history expands consent, access and deletion work. |
| D-09 | Enable a single approved webhook route, a designated account operator, monitored quota and manual fallback | Defer connectivity and continue staff-entered orders if ingress or account ownership is unresolved. |
| D-10 | Keep rules-only workflows pending approved accuracy, abstention and POS latency thresholds | A local pilot requires target-hardware measurement and held-out Thai evaluation before adoption. |

### Dependency remediation after baseline

The two audit entries traced to the Prisma CLI dependency on mysql2 3.24.4. The override is scoped to prisma and changes mysql2 to 3.25.0, removing named-placeholders. No other lockfile package versions changed. The CLI, adapter and generated client remain pinned to 7.10.1. npm ci on a separate copy, npm ls mysql2, both audit modes, Prisma validate, generation, and migrate status against the isolated ten-migration database passed. Both audit modes returned zero findings. The application continues to use PostgreSQL.
