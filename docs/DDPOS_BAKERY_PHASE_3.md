# Bakery Phase 3 verification

This checkpoint supersedes the Phase 3 forecast in DDPOS_BAKERY_PHASE_1_2.md. Only the local PostgreSQL 18 test environment received migration 20261224010000_production_costs. No rollout is authorized.

| Work | Status | Evidence and limits |
| --- | --- | --- |
| BAK-030, BAK-051 and AC-08b | BLOCKED | ProductionBatch, ProductionBatchItem, ProductionOperation, ProductValuation and ValuationActivation added. InventoryMovement and SaleItem have nullable cost fields. No live activation, COGS posting or profit reporting. Quantity-only checkout, adjustment, conversion, receipt and void reject valued SKUs. |
| BAK-031 and AC-02b | VERIFIED for exact-cost use | tests/integration/production.test.ts observes real blocking across two PostgreSQL sessions. Insufficient quantity leaves the second batch untouched. Late FK failures roll back stock and costs. tests/unit/costing.test.ts verifies exact bigint arithmetic. Fractional satang and dated lots are temporarily rejected pending policy. |
| AC-03b | VERIFIED | The original recipe snapshot, costs and lot movements survive publication of a replacement revision. |
| BAK-032, BAK-034 and AC-04 | BLOCKED | Planned 30, actual 28, waste 2 posts one valued output using a synthetic valuation. Zero output retains the loss without stock. Matching retry, changed payload, stale SKU and missing activation covered. Correction and rounding cases await owner decisions. |
| BAK-033 and AC-10a | VERIFIED for tested paths | Manager Chromium flow across two opening lots, failed completion before activation and retry with test activation in tests/e2e/production.spec.ts. Cashier domain permissions covered by integration. |
| AC-11a | VERIFIED for current migration | Compared eight legacy tables before and after excluding new nullable columns. No historical costs populated. Old build passed Chromium checkout and reprint before batch writes. Post-write isolated restore matched 18 tables including 23 batches and 49 operations. Six bakery and four production SQL checks returned no rows. See OPERATIONS_RUNBOOK.md for rollback limits. |
| Phase 4–6 | BLOCKED | Phase 3 gate remains open for work. No integrated fulfillment, reporting or LINE launch. Phase 7 optional and NOT RUN. |

## Pending decisions

D-02 requires expiry eligibility, required ingredients, treatment of returns and loss after start, and post-completion correction limits. D-07 requires rounding, cost basis, physical SKU coverage, additions and withdrawals, conversion, bundle allocation, voids and opening activation. The chosen first-sale rollout remains binding. A synthetic valuation demonstrates transaction behavior only.

D-03 and D-04 still require staff permissions for drafting and confirming, quote creation timing and handling of changed products and bundles. D-08 and D-09 must cover LINE routing identifiers, retention, credentials, ingress, quotas and notification operations before Phase 6. Do not use customer data for AI.

> Current scope update. The owner waived physical iPad testing. AC-11b is optional and NOT RUN. Device blockers below reflect the earlier scope.

## Regression checkpoint

2026-12-24, baseline a9a92b9. Unit 91/91, integration 124/124 in 18 suites including 12 production tests. TypeScript noEmit without incremental cache, lint and isolated build passed. Chromium targeted checks passed 3/3 with both flags enabled (production workflow, manager navigation and cashier restrictions). The previous build passed a separate pre-write checkout and reprint rehearsal. The pg client still warns about overlapping queries on a connection. Physical iPad UAT remains outstanding.

### BAK-032 and BAK-034 follow-up

After a fresh isolated backup and restore comparison, two regression tests reproduced a planned batch starting against an inactive or reclassified output. Both previously reached IN_PROGRESS. Start now locks the output Product after the batch and before ingredients and lots. Both tests verify rejection with unchanged batch, lot movements and reconciled ingredient balances. The contention test uses distinct output SKUs with a shared ingredient lot so the Product lock cannot mask contention. Production, recipe and stock-lock integration suites passed 33/33 including 14 production cases. TypeScript and scoped ESLint passed. The preceding 124-test run and Chromium results predate this change.

## Decision examples for owner review

These are proposals for review. They do not authorize activation or alter approved rules. Use synthetic data for every acceptance test.

| Decision | Recommended example and impact | Alternative and impact |
| --- | --- | --- |
| D-02 and D-07 lot rounding | A lot of 2 g costs 101 satang. Using 1 g takes 51 satang under half-up rounding. The last gram takes the remaining 50. Reconcile to 101 on depletion. | Carry fractional cost until completion. This requires additional precision in the lot ledger. |
| D-02 required lines and expiry | Require a positive quantity for each recipe ingredient and reject use after the labelled date in Bangkok. A missing line blocks start before any deduction. | Require a revised recipe for substitutions and reject dated lots from the start of the labelled date. This shortens the usable window. |
| D-02 returns and loss | Of 6 g issued at 1,200 satang, returning 1 g unused to the same lot restores 200 satang and reduces batch cost by 200. Reference the original movement and reason. Keep nonrecoverable use in cost. Close zero output as loss and disallow reopening. | A separate compensating operation after completion would also have to handle already sold output and reconcile historic costs. |
| D-07 physical SKU value | Opening 10 units at 1,000 satang plus 10 produced at 1,400 gives 20 at 2,400. A bundle using two removes 240. Transfer the full consumed value during conversion. Restore original cost on a valid void even if the average later changes. | Tracking each finished lot separately would require finished-lot allocation on every sale and conversion. |
| D-07 activation | Manager verifies every physical opening quantity and actual value, then activates ingredient-only costs with a UTC instant and Bangkok business date. Reject mismatches and retain unknown historical COGS. | Include labor and utilities after defining allocation inputs and verifying them before cutover. |
| D-03 and D-04 | Let cashiers draft and managers confirm. Quote at confirmation. If bundle contents change, require a new quote and atomic reallocation before pickup. Failed reallocation preserves the old hold. | Manager-only drafting reduces delegation. Honoring the old composition requires that the original components remain available and eligible. |
| D-08 and D-09 | Keep LINE offline pending approval of minimum routing data, retention, account owner, endpoint access, quotas and notice retries. Test with synthetic identities. | Without permission to retain routing identifiers, defer automated pickup notices. |
| D-10 | Keep optional AI disabled. Any later evaluation needs separately approved synthetic fixtures, success thresholds and resource limits. | A rules-only baseline avoids model dependencies and remains available for comparison. |

## Full regression after the start eligibility fix

2026-12-24. Isolated build passed. Integration passed 126/126 across 18 suites, including the 14 batch tests. Chromium passed 13/13 against the rebuilt application with both bakery flags enabled only for the test process. This includes the production flow, checkout retry, A4 print, stock receiving, navigation and permission checks. Before and after regression, backup and restore matched counts and sorted row hashes for Product, Sale, InventoryMovement, ProductionBatch, ProductionOperation, IngredientMovement, ProductValuation and migration history. Both read-only balance scripts returned zero rows on the final restore. This evidence does not cover physical iPad UAT or live activation.

## Owner approvals and implementation update

The current Spec §8 supersedes the earlier pending D-02 and D-07 examples. Actual use requires all ingredients. A labelled lot is valid through its Bangkok date. Unused material returns to its original issue during production with an audit reason. Finished stock uses moving weighted average and integer half-up allocation with the final residual. Purchases require actual cost. Additions and uncosted historical returns use the current average or a manager-entered total at zero stock. Covered voids restore the original cost.

- BAK-030 and BAK-031. Migration 20261224020000_production_returns adds the source movement reference and correction reason. modules/costing/calculator.ts uses bigint. A two-unit lot worth 101 satang allocates 51 then 50.
- BAK-032 through BAK-034. Production checks the output under lock at plan, start and sellable completion. The manager can return unused quantities without overwriting the issue. Production integration passed 20/20, including contention, replay, expiry, rollback and net consumption.
- BAK-051 walk-in scope. A manager reconciles physical counts with Product and the movement ledger and enters actual opening values. Product creation shares the activation lock. Sales, conversions, receiving, adjustment and void participate in valuation. A locked request prevents duplicate final-unit conversions and checkouts. Sales use the posting instant after Product locks. The sale-cost and valuation suites passed 14/14 after integrating the legacy return and adjustment rules.
- AC-11a. A backup of the isolated 12-migration database restored with matching counts and sorted row hashes across 19 tables, including 23 production batches, six return movements and one covered sale item. All six bakery and eight production queries returned no rows. The covered test sale consumed one of 28 units at 50 satang from a batch costing 1,400 satang.
- AC-08b. The browser exercised activation and closing a 28-piece batch worth 1,100 satang. The subsequent domain checkout recorded 39 satang on the first sale and preserved 1,061 satang. Fulfillment coverage and reporting remain separate Phase 4 and 5 checks.

Phase 3 development exit gate VERIFIED for AC-02b, AC-03b, AC-04, applicable AC-08b, AC-10a and AC-11a. Build, TypeScript and lint passed. Unit 92/92. Full integration 142/142 before the final fallback additions, then 14/14 sale cost and valuation plus 20/20 production. Rebuilt Chromium 13/13. Physical iPad AC-11b remains separate. No live rollout.
