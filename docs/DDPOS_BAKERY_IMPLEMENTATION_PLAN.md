# DDPos — Bakery Management Implementation Plan

- Revision: 1.1 | 2026-12-23
- Status: Source edits and tests authorized for Phases 0–6 in dependency order. Owner decisions remain gated. No authorization for commit, push, deployment or production migration.
- Repository: https://github.com/GameMasterTH/DDPos
- Baseline inspected tree SHA: `a9a92b9dc8f956b49d7e9cc703d7ee8f183b96ad`
- Specification: [DDPOS_BAKERY_SPEC.md](DDPOS_BAKERY_SPEC.md)

## Latest verification summary

The development baseline is a9a92b9 with uncommitted changes. The following status supersedes older "remaining gates" tables. No release is approved.

See the [final review and stabilization evidence](DDPOS_BAKERY_STABILIZATION.md) for the database guard, quote, exact purchase totals, migration 17, reconciliation and recovery checks. These follow the original phase checkpoints.

| Phase and tasks | Status | Acceptance evidence |
|---|---|---|
| 0 · BAK-001–006 | VERIFIED | AC-01 baseline repairs, transaction tests and AC-11a rehearsal in [Phase 0](DDPOS_BAKERY_PHASE_0.md) and [follow-up](DDPOS_BAKERY_PHASE_1_2.md) |
| 1 · BAK-010, 012 | VERIFIED | AC-01 and AC-10a browser checks |
| 1 · BAK-011 | VERIFIED for automation | Chromium and WebKit checks passed. The owner waived physical iPad UAT for this scope. AC-11b is optional and NOT RUN. |
| 2 · BAK-020–024 | VERIFIED | AC-02a, AC-03a, AC-10a and AC-11a in [ingredient and recipe evidence](DDPOS_BAKERY_PHASE_1_2.md) |
| 3 · BAK-030–034 | VERIFIED | AC-02b, AC-03b, AC-04, AC-08b activation, AC-10a and AC-11a in [batch evidence](DDPOS_BAKERY_PHASE_3.md) |
| 4 · BAK-040–046 | VERIFIED | AC-01, AC-05, AC-06, AC-07a/b, AC-08b pickup, AC-10a and AC-11a in [order evidence](DDPOS_BAKERY_PHASE_4.md) |
| 5 · BAK-050–053 | VERIFIED | AC-08a/b, AC-10a in [report evidence](DDPOS_BAKERY_PHASE_5.md). BAK-051 began in Phase 3. |
| 6 · BAK-060–063 | VERIFIED for synthetic scope | AC-09a/b, AC-10a and AC-11a in [simulation evidence and local migration incident](DDPOS_BAKERY_PHASE_6.md) |
| Live LINE | NOT RUN | D-09 approval covers simulation only. |
| 7 · BAK-070–073 | NOT RUN | Optional AC-10b and D-10 outside current scope. |

## 1. Delivery policy
Deliver incremental changes on the existing modular monolith. P0 covers core integrity, P1 covers operational features, and P2 covers optional work. The v1.0 estimate of 41 working days for Phases 0–6 and 10 additional days for optional AI remains a planning reference. Re-estimate from Phase 0 evidence, the Phase 4 transaction scope, and the D-07 COGS rollout decision. Source edits, commits, pushes, deployment, and production migration require separate authorization.

| Phase | Scope | Priority | Days | Dependency |
|---|---|---|---:|---|
| 0 | Baseline | P0 | 3 | None |
| 1 | Responsive shell | P1 | 4 | 0 |
| 2 | Ingredients / recipes | P0 | 7 | Phase 0 and D-01. Reuse current shell. |
| 3 | Production / batch costing | P0 | 8 | Phase 2 and D-02. Decide the D-07 rollout before offering output for sale. |
| 4 | Orders / reservations / fulfillment | P0 | 9 | Phase 0 for drafts and stock integration. Phase 3 for production-linked demand and the gates in §6 for activation. |
| 5 | Operational reporting / COGS reporting | P1 | 4 | Phases 3 and 4 for integrated operational reporting. The D-07 cutover independently gates COGS reporting. |
| 6 | LINE OA | P1 | 6 | Phase 4 drafts and the READY workflow for pickup notices. D-08, D-09, and deployment readiness. |
| 7 | AI prototype | P2 | 10 | 4; 6 for LINE AI |

Core domain work can use the existing shell after Phase 0. Schedule Phase 1 for the device workflow and defer cosmetic changes as needed. Phase numbering belongs to the bakery roadmap. The Specification is the source for acceptance criteria and owner decisions. A phase exit records evidence for each applicable criterion. A criterion deferred behind a later gate stays open.

## 2. Phase 0 — Baseline and release readiness

[Phase 0 evidence and proposed owner options](DDPOS_BAKERY_PHASE_0.md). Phase 0 AC-01 VERIFIED after repair. The follow-up Prisma-scoped override restored both npm audits to zero findings. Checked tasks indicate evidence collected. Release requires the exit criteria below.

- [x] BAK-001 Inspect local git status/HEAD, AGENTS.md, CLAUDE.md, local skills and installed Next.js documentation. Reconcile differences with remote baseline.
- [x] BAK-002 Read `docs/DDPOS_FINAL_RELEASE_GATE.md`, `docs/DDPOS_STABILIZATION_PLAN.md`, `docs/DDPOS_EXTENSION_ROADMAP.md`, `.github/workflows/ci.yml`, schema and all relevant migrations.
- [x] BAK-003 Record a reader/writer and lock-order matrix against Spec §5.3. Cover checkout cart and physical component rows, positive and negative adjustment, both conversion legs, Product creation and activation, bundle configuration, Supplier receiving/post, void, demo seed, and any additional writers. Trace POS list, SKU lookup, cart refresh, dashboard, receiving reorder, reports, search, and any other affected reads. Mark which paths currently check on-hand only and which states are read before acquiring locks.
- [x] BAK-004 Verify isolated database, backup/restore using `scripts/backup-postgres.ps1`, `scripts/restore-postgres.ps1`; run baseline gates below.
- [x] BAK-005 Record the Spec §8 decisions applicable to the next phase and produce the migration/test plan. Approve the D-07 rollout option before Phase 3 output goes on sale. Keep future owner decisions open until recorded.
- [x] BAK-006 Verify baseline stock and void behavior on isolated data, including a historical physical SKU reclassified as a bundle, and receiving or adjustment concurrent with SKU reclassification. Use controlled barriers for both orderings where relevant. Report observed failures and affected gates. Validate the proposed Shift/Sale/Order/Product lock order and the lock set for physical bundle components before reservation work.

**Exit gate.** AC-01 is verified on the baseline with any failures recorded as blockers for affected features. Record the isolated backup/restore rehearsal and baseline evidence for AC-11a. The stock and lock matrix, verification limits, and next phase's decisions are recorded. Existing unavailable printer hardware can remain BLOCKED for layouts outside the launch workflow.

## 3. Phase 1 — Responsive application shell

[Physical iPad UAT checklist and HTTPS preflight](DDPOS_IPAD_UAT.md) · [Results template](DDPOS_IPAD_UAT_RESULTS.csv). Optional reference only. The owner plans to connect via Tailscale later. Network setup and connectivity testing remain outside this change.

[Phase 1 and 2 verification](DDPOS_BAKERY_PHASE_1_2.md). The later owner decision supersedes the earlier device blocker.
- [x] BAK-010 Extend `components/layout/AppShell.tsx`, `AppTopBar.tsx`, `MainMenu.tsx`, `MainMenu.module.css`, `navigation.ts`, `app/globals.css`, `components/ui/styles.ts` only where needed.
- [x] BAK-011 Extend `tests/e2e/app-shell.spec.ts` and `pos-workflow.spec.ts` where needed. Keep optional physical iPad Safari UAT separate from automated results. If performed, record both orientations, with touch targets, dialogs, scrolling, keyboard, POS cart, pending/error/retry, and the applicable A4 receipt workflow. Record automated browser results independently from device UAT.
- [x] BAK-012 Preserve existing navigation permissions and print CSS; no placeholder links to unreleased features.

**Exit gate.** Relevant AC-01 regressions and AC-10a permissions pass. Physical iPad evidence under AC-11b is optional for this scope.

## 4. Phase 2 — Ingredients and recipes
- [x] BAK-020 Resolve D-01 before finalizing the receiving schema. Record base units, precision, quantity limits, receiving, opening ingredient valuation, and the owner decision on lot/expiry. Add additive migrations under `prisma/migrations/` and update `prisma/schema.prisma`.
- [x] BAK-021 Create `modules/ingredients/{schema,service,actions}.ts`. Reuse Supplier and the existing audit, validation, and transaction conventions. Implement receipt posting, replay, and ledger and valuation reconciliation under Spec §5.1.
- [x] BAK-022 Create `modules/recipes/{schema,service,actions}.ts`; immutable versioned recipes, scale quantities and validate product output.
- [x] BAK-023 Create `app/(protected)/ingredients/page.tsx`, `recipes/page.tsx`, corresponding `components/ingredients/`, `components/recipes/`; extend `lib/server/authorization.ts`, `lib/server/navigation.ts`, `components/layout/navigation.ts`.
- [x] BAK-024 Add `tests/integration/ingredients.test.ts` and `recipes.test.ts`. Update integration and E2E cleanup paths affected by new foreign keys, including suite-local reset logic. Use `tests/integration/fixtures.ts` for data fixtures where appropriate.

**Exit gate.** AC-02a, AC-03a, and AC-10a pass. Verify AC-11a for the schema change. The release covers ingredients and revisioned recipes. Historical batch validation belongs to Phase 3.

Phase 2 AC-02a, AC-03a, AC-10a and AC-11a VERIFIED on isolated data. Keep the switch off pending release authorization.

## 5. Phase 3 — Production and costing foundation
[Production, valuation and restore evidence](DDPOS_BAKERY_PHASE_3.md).

Owner approved actual use by lot, same-lot returns before completion, half-up proportional costing with final residual, manager opening reconciliation and first-sale moving weighted average COGS. Bring BAK-051 forward. Block sellable output until opening reconciliation, valuation and applicable AC-08b checks pass. D-03, D-04 and D-06 approvals are recorded in Spec §8.
Current evidence and decision dependencies are tracked in [Phase 3 verification](DDPOS_BAKERY_PHASE_3.md). Phase 3 development gate passed on the isolated database. Live rollout is not authorized.

- [x] BAK-030 Resolve D-02 and the D-07 rollout option. Define the batch state and quantity contracts, cost basis, corrections and reversal policy, and structured batch reference on finished-goods movements. Add batch and applicable valuation migrations.
- [x] BAK-031 Create `modules/production/{schema,service,actions}.ts` and `modules/costing/calculator.ts`; deterministic precision/rounding tests.
- [x] BAK-032 Post batch completion through a transaction-aware finished-goods operation. Validate SKU eligibility under lock, preserve the shared Product lock rules, and commit batch, quantity, movement, and audit together. Plan compatibility with reservation and valuation activation.
- [x] BAK-033 Create `app/(protected)/production/page.tsx`, `components/production/ProductionClient.tsx`; update navigation/RBAC.
- [x] BAK-034 Add `tests/integration/production.test.ts` and `tests/unit/costing.test.ts`. Cover concurrent starts, rollback, start and complete replay, immutable historical batches, waste, zero yield, and disabled or reclassified output SKUs.

**Exit gate.** AC-02b, AC-03b, AC-04, and AC-10a pass. Verify AC-11a for the schema change. Under the first-sale COGS option, complete the valuation activation work in BAK-051 and the applicable AC-08b snapshot checks before offering production stock for sale. Under deferred COGS, record batch costs and leave sale COGS unknown until the later cutover. Record which option the owner approved.

## 6. Phase 4 — Orders and reservations
[Isolated transaction, recovery and migration evidence](DDPOS_BAKERY_PHASE_4.md).
Owner approved both operators drafting, confirming, allocating and marking READY. Late pickup needs manager acceptance or cancellation. Preserve stale holds during SKU or composition changes until successful reconfirmation or cancellation. See Spec §8.

- [x] BAK-040 Record the D-03 and D-05 rules that affect order drafts, confirmation, and cancellation before implementing those transitions. Resolve D-08 before collecting identifiable customer data. For reservations and fulfillment, confirm the remaining D-03 and D-05 rules, the D-04 price, promotion and bundle rules, and the D-06 permission and shift rules. Add Order, OrderItem, and StockReservation with unique sale linkage, physical component allocations, and per-operation replay constraints.
- [x] BAK-041 Create `modules/orders/{schema,service,actions,reservation}.ts`. Deliver drafts and approved unallocated demand separately from allocation, readiness, cancellation/expiry release, and fulfillment. Keep Phase 3 as a dependency for production-linked demand. Add an explicit activation gate for the stock-affecting operations.
- [x] BAK-042 Extract transaction-aware checkout logic while preserving the existing walk-in action, fingerprint semantics, shift behavior, and receipt snapshots. Implement the scoped operation identity and atomic sequence in Spec §5.3. Pass quote, authorization, replay, shift close, and failure rollback cases. Apply the approved fulfilled-order void and refund rules in the existing void path.
- [x] BAK-043 Apply the stock contract to every reader and writer in the BAK-003 matrix. Implement the reviewed lock order and common availability guard across `modules/sales/`, `modules/inventory/`, `modules/products/service.ts`, `modules/promotions/service.ts`, `modules/suppliers/service.ts`, and applicable production paths. Reconcile POS list, SKU lookup, cart refresh, inventory and low-stock views. Check that the promotion engine still uses the authoritative approved pricing inputs and that bundle availability uses physical component allocations.
- [x] BAK-044 Create `app/(protected)/orders/page.tsx`, `components/orders/OrdersClient.tsx`; extend `components/pos/PosClient.tsx` and RBAC/navigation.
- [x] BAK-045 Add `tests/integration/orders.test.ts` and extend `checkout.test.ts`, `conversion.test.ts`, `promotions.test.ts`, `products-inventory.test.ts`, `receiving.test.ts`, `shifts.test.ts`, and `tests/e2e/pos-workflow.spec.ts` as needed. Use separate connections and barriers for both orderings of reservation versus checkout, conversion, and adjustment, shared bundle stock, configuration changes, cancel/expiry versus fulfillment, shift close, and duplicate fulfillment. Prove the result with balance, reservation, ledger, Sale, Payment, and audit assertions.
- [x] BAK-046 Rehearse rollout, stopping new reservations, and recovery with live-shaped holds on an isolated database. Record how staff access existing orders during rollback and the conditions for reverting app versions.

**Draft exit gate.** AC-07a and applicable AC-10a pass. Verify AC-11a for the draft schema change. The release can capture approved drafts or unallocated demand. Reservation and fulfillment remain disabled.

**Reservation and fulfillment exit gate.** AC-01, AC-05, AC-06, AC-07b, and AC-10a pass, with AC-11a verified for the schema and rollback. Every relevant writer and reader is covered, the owner rules are recorded, and the test suite proves one coherent outcome under contention. If COGS is already active, include active-cost fulfillment snapshot and void coverage from AC-08b before enabling fulfillment.

## 7. Phase 5 — Dashboard, reports and COGS
[Reporting and COGS evidence](DDPOS_BAKERY_PHASE_5.md).
- [x] BAK-050 Extend `app/(protected)/dashboard/page.tsx`, `components/dashboard/DashboardClient.tsx`, `modules/sales/queries.ts`, `lib/server/notifications.ts`, `lib/server/global-search.ts`.
- [x] BAK-051 Finalize D-07 and implement valuation across opening balances, receiving, production, conversion, bundles, adjustments, checkout and void. Add nullable line snapshots and cover walk-in and fulfillment as they are enabled. Record the effective Bangkok business date and UTC instant, reconcile opening quantity and cost, and verify the first covered transaction. Bring the necessary activation work forward to Phase 3 when first-sale COGS is approved.
- [x] BAK-052 Extend `modules/reports/{service,schema,csv}.ts`, `components/reports/ReportsClient.tsx`, and `app/api/reports/export/route.ts` where necessary. Separate sales by sale date, refunds by refund date, and drawer cash by shift. Keep order and production demand out of realized sales. Keep unknown cost visible and gate profit and margin on verified coverage.
- [x] BAK-053 Extend `tests/integration/reports.test.ts`, `transactions-dashboard.test.ts`, and `tests/unit/csv-export.test.ts`. Reconcile datasets across cutoff, cross-day and cross-shift voids, unknown/mixed cost, CSV formula escaping and row limits, and legacy receipts.

**Operational reporting exit gate.** AC-08a and AC-10a pass. The operational dashboard can release while the COGS criteria stay open and profit figures stay disabled.

**COGS reporting exit gate.** AC-08b passes after verifying the cutover, covered write paths and cost coverage. Verify AC-11a for the schema change. Publish the covered period and basis in UI and CSV.

## 8. Phase 6 — LINE OA
[Simulation evidence and migration incident](DDPOS_BAKERY_PHASE_6.md). The checklist covers only the authorized synthetic environment. Live channel credentials, real quota, public HTTPS ingress, hosting, account access and launch remain NOT RUN pending separate approval.
- [x] BAK-060 Resolve D-08 and D-09. Verify official Messaging API requirements, credentials, endpoint-only HTTPS ingress, quotas, retention, and audit identity. Keep POS routes and PostgreSQL private.
- [x] BAK-061 Create `app/api/line/webhook/route.ts` and `modules/line/{service,schema,client,signature}.ts`. Verify the raw request before persisting events and prove durable deduplication and restart recovery. The baseline `proxy.ts` excludes `/api`. Enforce verification in the handler and review the external ingress independently.
- [x] BAK-062 Integrate order drafts and pickup notifications through `modules/orders/service.ts`. Use persistent outbound delivery and retry state with the supported provider contract. Staff retain order confirmation and cash pickup operations.
- [x] BAK-063 Extend `lib/server/env.ts`, `.env.example`, and `docs/OPERATIONS_RUNBOOK.md`. Add `tests/integration/line-webhook.test.ts` for invalid signatures, repeated/concurrent/out-of-order delivery, processing interruption, and retries. Cover outbound failures and duplicate delivery attempts.

**Exit gate.** AC-09a, AC-09b, AC-10a, and AC-11a for the new durable state pass. Test endpoint-only access and recovery. Live account testing and launch remain gated by owner approval under D-09.

## 9. Phase 7 — Optional AI experiment
- [ ] BAK-070 Resolve D-10 and any D-08 data-use requirements. Define Thai intent/action schema, anonymized dataset, held-out evaluation, and latency/resource budget. Compare against the rules-only baseline.
- [ ] BAK-071 Benchmark 1.5B–3B Q4 model on target GTX 1060 6GB / RAM 24GB while POS is under load; verify runtime support.
- [ ] BAK-072 Create optional `modules/ai/{client,schema,router,tools,service}.ts`; allowlisted read queries and draft proposals, validation, timeout, feature flag and fallback.
- [ ] BAK-073 Evaluate KEV and Colab QLoRA only if baseline shows measurable need; check licensing and privacy. Add `tests/unit/ai-routing.test.ts` and adversarial/failure tests.

**Exit gate.** AC-10a and AC-10b pass. Record measured results against D-10 thresholds and demonstrate that disabling AI leaves manual POS and approved LINE workflows operational. Adoption remains optional.

## 10. Release and migration gates (every phase)
1. Review approved scope, affected files, contracts, migration, security and compatibility.
2. Use additive expand/backfill/switch migrations. Rehearse on an isolated copy and verify counts, ledger reconciliation, and historical receipts. Exercise the AC-11a checks applicable to the phase, including new reservations, quantities, or valuations where relevant.
3. Rehearse app rollback and database recovery as separate operations. With active holds, stop new allocations and keep reservation-aware writes in place until outstanding holds are consumed or released under the approved policy and balances reconcile. Revert to a pre-reservation binary only after that condition is verified. After COGS activation, keep valuation-aware writes in place. If a rollback removes that capability, pause affected writes and reconcile before restarting valuation-aware processing or applying an owner-approved new cutover.
4. Run targeted and full relevant regressions. Record the exact command, environment, result, and evidence per criterion. For test migration and destructive test suites, verify the target host, database name, and role for `TEST_DATABASE_URL`, `DATABASE_URL`, and `MIGRATION_DATABASE_URL` according to their actual use. Web E2E runs use `TEST_DATABASE_URL` for the app database.
5. Review the diff, update the runbook, and obtain release approval before any commit, push, or deployment that requires it.

```bash
npm ci
npm run db:generate
npm run lint
npx tsc --noEmit
npm run test
npm run db:migrate:deploy
npm run test:integration
npm run build
npm run test:e2e
npm audit
```

**Database targets.** The command list is for an isolated test environment. Apply migrations to the verified isolated `ddpos_test` before integration and E2E. Prisma CLI uses `MIGRATION_DATABASE_URL` when set, with `DATABASE_URL` as fallback. Integration and E2E run `TRUNCATE … CASCADE`. Verify the restore target separately because `scripts/restore-postgres.ps1` invokes `pg_restore --clean`. Production migration requires separate approval and the approved migrator role. Follow [Database Operations](DATABASE_OPERATIONS.md) and the [Operations Runbook](OPERATIONS_RUNBOOK.md).

## 11. Risk register
| Risk | Severity | Control / owner |
|---|---|---|
| Reservation bypass / deadlock | High | Developer: writer inventory, shared lock protocol, concurrency tests |
| Double production or fulfillment | High | Developer: unique requests, fingerprints, atomic transactions |
| Incorrect COGS or incomplete coverage at cutover | High | Owner approves D-07. Developer verifies the opening balance, capture path, and report coverage before publication. |
| Unsafe rollback with existing holds or valued inventory | High | Operator and developer retain compatible writes until reconciliation under §10. |
| Migration data loss | High | Operator: verified backup/restore and staged rollout |
| LINE spoofing/replay/privacy | High | Developer: signature, durable dedupe, minimal data |
| AI resource contention / hallucination | High | Developer: isolated process, benchmark, no privileged writes |
| Missing food safety traceability | High if required | D-01 confirmed. Verify batch links to internal lots and label data before production release. |

## 12. Version proposal
v0.2 Bakery Foundation (Phases 1–2); v0.3 Production (3); v0.4 Orders (4); v0.5 Connected Bakery (5–6); v0.6 optional AI (7); v1.0 after operational acceptance. Version changes require approval.

## 13. Coding agent handoff
Read the companion Specification and repository instructions. Start only the authorized phase. Before editing, record local HEAD, source evidence, affected files, proposed schema and API contracts, owner decisions, tests, and rollback. Preserve existing architecture and cash-only scope. Record VERIFIED, NOT RUN, BLOCKED, or UNAVAILABLE for each applicable criterion at the exit gate. Only implementation and verification evidence can close a task. Use the phase evidence links and the latest verification summary for current status. Earlier checkpoint tables record the decisions outstanding at that time.
