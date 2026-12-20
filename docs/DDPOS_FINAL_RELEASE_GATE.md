# DDPos — Final Release Gate v1.0

Baseline: `d1496693d4dbde0e6f24420fde5a390be37917dd` (2026-12-20). CI run 50616296598: success. Mode: REVIEW / TEST / targeted BUGFIX only. Freeze existing CASH-only, single-store, single-process scope. This is a release acceptance plan, not a list of confirmed defects.

## Agent contract

Read repository and nested AGENTS.md, global Windows AGENTS.md and relevant E:\AgentSkills / .agents/skills if available. Inspect HEAD, git status, diff, schema, migrations and existing tests. Reuse evidence from passing tests at the same HEAD; do not rewrite working code. No new dependencies, features, architecture, commits, pushes or deployment without approval. Never run destructive tests against live data. Use isolated ddpos_test and ddpos_restore_verify; redact credentials. Record VERIFIED / NOT RUN / UNAVAILABLE / BLOCKED with evidence. Fix only reproducible release-blocking defects, add regression tests, then rerun affected gates. Do not manufacture bugs to satisfy this checklist.

## A. Remaining specific concerns from the last review

- [ ] A1 Policy: confirm with owner that out-of-shift refunds actually use manager cash reserve; identify responsible person and manual reconciliation procedure. Existing Sale/Audit projection is sufficient if accepted; do not build a reserve balance ledger unless required. Do not invent owner approval. Verify same/cross/no-shift refund, discounted net, duplicate void, rollback, Bangkok date boundary, RBAC, CSV, immutable closed-shift snapshot.
- [ ] A2 Concurrency: existing hardening tests use independent clients and Promise.all; add controlled transaction barriers where missing to prove both orderings of checkout/close, cash movement/close, void/close. Verify simultaneous same request and conflicting payload, no double effects. Exercise bundle config vs checkout/adjustment/receiving/conversion, nested bundle creation, shared component checkout, historical void. Inspect all write paths for stale isBundle/active checks; checkout currently locks cart product IDs, not necessarily every component before reading. Check lock ordering across cart and component rows; reproduce any deadlock or stale-state violation before changing implementation. Run bounded repeated contention at 2/5/10 clients as resources allow; record iterations, conflicts, retries, invariant failures. Expected business conflicts are acceptable; unhandled failures or corrupt state are not.
- [ ] A3 Recovery: run actual backup and restore into isolated ddpos_restore_verify; execute documented SQL against restored data. Check gross/discount/net, exactly one CASH payment per sale (including missing/duplicate rows and null cash fields), stock ledger, virtual stock zero, original receipt/payment preservation, legacy refund attribution. Test deliberate mismatch fixtures. LEGACY_UNKNOWN is a review item, not automatically corruption. Confirm restore duration, health and login; never overwrite live database.
- [ ] A4 Report completeness: export currently caps at 5000 rows. Verify UI/export clearly indicates truncation or rejects oversized exports with actionable date-range guidance; do not silently present partial CSV as complete. Test boundary 5000/5001. Verify refund summary versus detail limits and Bangkok date semantics. This is a static concern, not a reproduced defect.

## B. Frozen release acceptance matrix

| Gate | Acceptance / evidence |
|---|---|
| Auth | Valid/invalid login, session expiry/logout, secure cookie settings appropriate to HTTPS, password hashing, rate limit, no credential leakage. |
| RBAC | Server-side permission tests for every privileged mutation and report/export; unauthenticated and cashier requests denied where appropriate. |
| Input security | Validate malformed, oversized, negative and overflow inputs; parameterized SQL; check CSRF/origin protections for state-changing routes, XSS and CSV injection, secret redaction. |
| Checkout | Authoritative price, integer satang, quantity bounds, cash received/change, stale prices/discounts, duplicate submissions; one sale/payment/stock effect; rollback on failure. |
| Promotions | Buy 4 get 1 at quantities 3/4/5/9/10, deterministic discounts, non-stacking per existing policy, all units deducted, immutable receipt snapshots. |
| Inventory | Opening/adjustment/receiving/conversion/sale/void reconcile to ledger; no negative stock; inactive products cannot be sold; check concurrent writes. |
| Conversion | Whole cake to slices (configured ratio), insufficient stock, duplicate request, atomic debit/credit, historical rule snapshot. |
| Bundle | Shared component demand, zero virtual stock, no nested bundles, no conversion with physical stock, historical component restoration, config concurrency. |
| Shift | Open/close, duplicate open, cash in/out, exact/over/short count, checkout and void attribution, immutable closing snapshot; A2. |
| Refund | Full void only per existing scope, manager authorization, net amount, stock restored once, audit, no unrelated shift deduction; A1. |
| Reports | Gross/discount/net reconcile, sale date distinct from refund date, Bangkok boundaries, legacy fallback, role checks, CSV encoding and formula protection; A4. |
| Suppliers | Valid receiving, invalid quantities, inactive/virtual SKU rules, atomic stock and receiving record, duplicate request handling per existing contract. |
| Database | Fresh migration and upgrade from supported previous schema on isolated copy; constraints, indexes and historical data preserved. |
| Recovery | A3, documented recovery steps and backup retention/location verified. |
| Deployment | Production build/start and health check, persistent DB, least privilege, HTTPS/private network, secrets outside repo, restart persistence, trusted proxy/rate limit configuration. |
| Dependencies | Audit current lockfile; assess actionable vulnerabilities in deployed runtime; no forced major upgrades. |
| UI/E2E | Login, manager product setup, cashier sale, promotion, bundle, conversion, receiving, refund, reports and close shift; error states, repeated submit, refresh/reprint; test supported browsers/screens. |
| Receipt | Correct totals and snapshots, A4/58/80mm preview; physically test only printer/layout actually used at launch. Unused hardware is deferred, not a blocker. |
| Docs | README/runbook match actual scope, cash policy, deployment/recovery steps and known limitations. |

## C. Verification commands

Inspect package scripts first. Run applicable npm ci, npm run db:generate, npm run lint, npx tsc --noEmit, npm run test, migration deploy against isolated test DB, npm run test:integration, npm run build, npm run test:e2e, npm audit. Use actual project commands if different. Record exit codes and test counts. CI evidence at identical HEAD may satisfy automated checks; it does not substitute for local deployment, restore or operator UAT. Never print connection strings. Review final diff/status.

## D. Stop rule / release decision

1. RELEASE BLOCKED only for reproducible security/authorization failure, incorrect money/stock, lost or duplicate transaction, unsupported migration/recovery failure, inability to complete essential launch workflow, or unresolved essential business policy. Missing evidence for essential gates remains NOT RUN/BLOCKED, not a pass.
2. RELEASE ACCEPTED when essential gates pass, owner approves cash policy and UAT, backup restore succeeds, and no release-blocking defects remain. Document accepted residual risks and unused optional hardware. Cosmetic issues, speculative optimizations, new features and broader enterprise requirements go to backlog, not another stabilization cycle.
3. Freeze this matrix for the current release. Subsequent review checks evidence against these same IDs/gates; do not expand scope unless a newly demonstrated material security/data-integrity defect or explicit owner scope change warrants it. No finite test suite guarantees zero bugs.
4. Final report: baseline/final SHA; gate-by-gate status and evidence; reproducible defects fixed; owner decisions; unverified items; accepted risks; final RELEASE ACCEPTED or RELEASE BLOCKED with exact reasons. No vague additional hardening recommendations after acceptance.

## Current evidence and limitations

At baseline, GitHub CI lint/typecheck/unit/integration/build succeeded. P1/P2 implementation exists; no local E2E, real restore or hardware verification was performed by this reviewer. A1–A4 are remaining review concerns, not all confirmed bugs. Global Windows instructions and local project skills are inaccessible to this reviewer; agent must inspect them locally. No repository changes or tests executed in preparing this plan.
