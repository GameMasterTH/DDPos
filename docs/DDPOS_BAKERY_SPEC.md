# DDPos — Bakery Management Technical Specification

- Revision: 1.1
- Date: 2026-12-23
- Status: Source edits and tests authorized for Phases 0–6 in dependency order. Owner decisions remain gated. No authorization for commit, push, deployment or production migration.
- Repository: https://github.com/GameMasterTH/DDPos
- Baseline: main, inspected tree SHA `a9a92b9dc8f956b49d7e9cc703d7ee8f183b96ad`
- Companion: [Implementation Plan](DDPOS_BAKERY_IMPLEMENTATION_PLAN.md)

## 1. Purpose and scope
Extend the existing single-store POS into a bakery management system covering ingredients, recipes, production, costing, pre-orders, reservations, operational reporting and LINE OA. Optional AI must remain outside the critical transaction path. Preserve existing cash-only sales, shifts, promotions, bundles, stock conversion, receipts and historical records.

## 2. Existing architecture and evidence
Retain Next.js App Router, React, TypeScript, Tailwind, PostgreSQL, Prisma and Zod. Existing conventions: `app/(protected)/`, `components/`, `modules/<domain>/{actions,schema,service}.ts`, `lib/server/`, `prisma/`, and unit/integration/E2E tests. No microservices, new ORM, Redis, queue infrastructure or native iPad app by default.

| Existing source | Responsibility / reuse |
|---|---|
| `prisma/schema.prisma` | 21 models, 7 enums; additive migrations |
| `modules/sales/service.ts` | `checkoutSale`, fingerprint, receipt mapping, transactional checkout |
| `modules/inventory/service.ts` | `adjustStock`, inventory ledger |
| `modules/inventory/conversion.ts` | `executeStockConversion`, integer SKU conversion |
| `modules/suppliers/service.ts` | Supplier master, finished-goods receiving, and reorder queries |
| `modules/products/service.ts`, `modules/promotions/service.ts` | Opening stock, SKU activation, POS availability, and bundle configuration |
| `modules/promotions/engine.ts` | Server-authoritative promotion evaluation |
| `modules/sales/queries.ts` | Dashboard and transaction reads |
| `modules/reports/service.ts` | Sales reports and CSV |
| `lib/server/authorization.ts` | RBAC permissions |
| `lib/server/navigation.ts`, `components/layout/navigation.ts` | Feature visibility and navigation |
| `lib/server/notifications.ts`, `lib/server/global-search.ts` | Extend operational alerts and search |
| `docs/DDPOS_EXTENSION_ROADMAP.md`, `README.md`, `AGENTS.md` | Existing constraints and engineering rules |

At this baseline checkout locks the applicable Shift and cart Product rows, then updates physical stock for items and bundle components. Checkout, negative adjustment, and conversion compare directly against `Product.stockQty`. There is no reservation or sale COGS model. Walk-in pricing and promotion evaluation use server data at checkout. The existing void operation restores quantities from the sale snapshots and attributes cash refunds separately from the original sale. Revalidate the call graphs, schema, migrations, and tests before implementing the proposed contracts below. Database concurrency, deployment, restore, and device acceptance remain to be verified. [Checkout](../modules/sales/service.ts) · [Adjustment](../modules/inventory/service.ts) · [Conversion](../modules/inventory/conversion.ts) · [Void](../modules/sales/queries.ts)

## 3. Architecture and invariants
Use modular monolith; UI -> authenticated action/route -> Zod validation -> domain service -> Prisma transaction -> audit. LINE uses a narrowly scoped webhook identity, not an interactive manager session. AI calls allowlisted tools only. All amounts remain integer satang; quantities use explicit units. Preserve immutable historical snapshots, deterministic lock ordering, conditional writes and idempotency. Never expose PostgreSQL publicly. Keep Asia/Bangkok business dates and existing UTC storage conventions.

## 4. Proposed logical data model
Phase 2 implements Ingredient, IngredientLot, IngredientMovement, IngredientReceipt, IngredientReceiptItem, Recipe and RecipeItem in [the expanded schema](../prisma/schema.prisma). See [migration and verification evidence](DDPOS_BAKERY_PHASE_1_2.md). Remaining models require phase-level review.

| Entity | Essential fields / constraints |
|---|---|
| Ingredient | id, unique code, name, baseUnit, quantity, active, lowStockThreshold, valuation |
| IngredientLot | internal lot identity per receipt line or opening balance, optional supplier lot and labelled expiry, quantity and value remaining, source and movements traceable to production |
| IngredientMovement | ingredientId, signed quantity, reason, actor, source reference, timestamp; append-only |
| IngredientReceipt | supplierId (absent for opening), status, distinct draft and post request IDs and fingerprints, postedAt, actors |
| IngredientReceiptItem | receiptId, ingredientId, quantity, totalCostMinor |
| Recipe | productId, version, expectedYield, active; unique product/version |
| RecipeItem | recipeId, ingredientId, quantity; unique recipe/ingredient |
| ProductionBatch | recipeId, recipe snapshot, state, planned and actual sellable yield, waste, attributable cost, and per-operation replay identity |
| ProductionBatchItem | batchId, ingredientId, planned and consumed quantities, cost snapshot, and traceable corrections |
| InventoryMovement extension | structured production reference for output and reversals. Preserve historical movement records and links to sales. |
| Order | unique orderNo, channel, status, pickupAt, no customer identity or free-text contact in Phase 4, unique nullable saleId, and per-operation replay identity |
| OrderItem | orderId, productId, quantity, SKU and quote snapshots, and immutable bundle expansion for the allocation |
| StockReservation | order and order-line references, physical productId, positive quantity, state, expiry metadata where applicable, and an index for active allocations by product |
| LINE event receipt | unique webhook event ID, processing status, minimal retained metadata |
| SaleItem extension | nullable line COGS snapshot with valuation basis and traceable physical component costs where required. Null represents unknown. |

Under D-01, support grams and millilitres to 0.001 and whole pieces only. Use exact integer subunits or fixed precision Decimal and reject excess precision. Keep `Product.stockQty` integer. Receive by total cost per line in satang. Opening balances require measured quantities and actual value. Assign internal lots to all physical receipts, retain supplier lot and expiry when labelled, and link consumption to production by lot. Reconcile lot quantities and value, including zero-stock cases.

## 5. Functional contracts
### 5.1 Ingredients and recipes
Manager-only writes initially. Reuse Supplier and maintain a separate ingredient ledger. Ingredient receipts transition from `DRAFT` to `RECEIVED` or `CANCELLED`. Posting updates the receipt, stock, valuation, ledger, and audit in one transaction. An authorized retry with the same posting request and canonical payload returns the recorded result. A changed payload under that request ID conflicts. A posted or cancelled receipt cannot be posted as a fresh operation.

Validate active ingredients, positive quantities and yield, and a physical output SKU. Publish recipe changes as new revisions and retain the existing revisions. Use the approved base unit, scale, limits, rounding, and lot policy (D-01) in receipts, recipes, batches, adjustments, and reports. Example fixture for 30 brownies uses cocoa 50 g, flour 180 g, eggs 4 pcs, sugar 300 g, chocolate 360 g, and butter 180 g. Weigh the half teaspoon of baking powder before converting to base units.

### 5.2 Production
The proposed progression is `PLANNED`, `IN_PROGRESS`, then `COMPLETED`. Start pins the recipe revision and atomically posts the ingredient quantities and cost snapshots accepted under D-02. Start records actual consumption by lot. Allocate batch cost to actual sellable yield and record waste. Corrections reference the original consumption with audited ledger movements. Stock and snapshots stay unchanged when start fails.

Complete atomically records actual yield and waste, increments the existing physical Product by actual sellable yield, and records a batch-linked InventoryMovement and audit event. Check SKU eligibility when publishing a recipe. Revalidate the active physical output under the Product lock before consuming ingredients at start and again before posting sellable output. Zero yield records loss with no finished stock or unit cost. Use separate replay identities for start and complete. An authorized identical retry returns the original result and a changed payload conflicts. Record expiry only when supported by the approved lot policy.

### 5.3 Orders and reservations
#### Order and stock states

- Order progression is `PENDING`, `CONFIRMED`, optional `IN_PRODUCTION`, `READY`, then `COMPLETED`. Allow `CANCELLED` before completion according to D-03 and D-05. Validate every transition on the server. The order state records the workflow. Allocation records which physical quantities support it. Drafts and unallocated future demand create no inventory movements, payments, or sales.
- For a physical SKU, `onHand` is `Product.stockQty`, `reserved` is the sum of active allocations, and `available = onHand - reserved`. After every commit, `0 <= reserved <= onHand` and on-hand quantity reconciles with the inventory ledger. Walk-in sales, adjustments, and conversions may consume only `available`. Fulfillment consumes the allocations owned by the order being fulfilled. Reservation creation, release, and consumption each take effect once. Reservation changes alone leave on-hand stock and the physical movement ledger unchanged.
- Virtual bundles carry zero physical quantity. Allocate their physical components using an immutable snapshot of the bundle expansion. Aggregate requirements for the same physical SKU across bundle lines and direct item lines before checking availability. Bundle sellable quantity is the minimum of the available component quantities divided by their required quantities, rounded down. Apply the approved D-04 rule if bundle composition or SKU eligibility changes before pickup. Any reallocation releases and replaces allocations atomically.
- A reservation is active until its transaction commits a terminal release or consumption. Count active allocations until that commit. Resolve the timing of allocation, partial allocation, expiry eligibility, expiry processing, and ready-state requirements under D-03. Serialize expiry, cancellation, allocation, and fulfillment of the same order. Recheck the applicable state and deadline within the transaction.

#### Shared inventory transaction rules

- Use one lock protocol across reservation changes and stock mutations. Preserve the existing Shift-first rule where a shift applies. The proposed order for rows that already exist is Shift, Sale, Order, then Product. Phase 0 must validate this order against all call graphs before adopting it. Choose one canonical ordering for the full set of physical and bundle Product IDs, including component rows. Verify the expansion and SKU state after locking. Retry the whole transaction if the set has changed and cannot be used in that order.
- Apply the invariant to walk-in checkout, fulfillment, adjustments, conversion, receiving, void, opening stock, production, and any other writer found during baseline. Coordinate bundle configuration and SKU activation with allocation and stock posting. Guard or reject changes that invalidate existing allocations under the applicable owner policy. Recheck quantity and eligibility after locking, then commit the balance, movement, and audit changes together.
- Expose explicit on-hand, reserved, and available meanings in POS list, SKU lookup, cart recovery, inventory, and reports. Use available for point-of-sale sellability and label the measure explicitly in stock alerts and reorder views. Compute availability consistently from committed state for the requested view and revalidate during the write, including when the client view is stale.

#### Cash fulfillment

After the scheduled pickup time only a manager may approve late collection. Require a fresh review each Bangkok day. After the pickup date, reconfirm the quote following that day's approval. The revised price expires at the next Bangkok midnight. Preserve the existing allocation until atomic replacement or cancellation. The current quote cannot be replaced merely because a promotion or price has changed.

- Keep the walk-in checkout entry point and its existing fingerprint, role checks, shift behavior, and receipt snapshots. Reuse checkout calculation and persistence through a transaction-aware interface so fulfillment owns a single transaction. The server verifies permission, shift eligibility, order state, quote, and the order's own active allocations for all physical quantities being sold. In that transaction it consumes those allocations, posts the physical decrement, creates one cash Sale with its Payment, receipt snapshots, movements and audit, links `Order.saleId`, and transitions the order to `COMPLETED`. A failed step rolls the entire operation back.
- Scope replay protection to fulfillment. Bind the operation to the order, authorized actor, and canonical payload including cash and the accepted quote or order revision. An authorized matching retry returns the original receipt. Changed data under the same request ID conflicts. Enforce a single linked sale even when requests use different IDs. Define the response to a duplicate submitted by a different operator under D-06 without granting new sale or receipt access.
- D-04 locks quoted prices and promotions. Hold prices and promotions through the end of the pickup day in Asia/Bangkok. Require a revised quote after expiry while retaining holds. The server calculates totals. Under D-05, the manager cancels before completion and releases holds. After completion only the manager can refund and void, with a complete return in resellable condition. Preserve the order-to-sale link and prohibit reopening. D-03 governs late pickup. Release fulfillment only after those rules are approved and tested. Preserve cash refund attribution to the applicable shift or manager reserve and retain the original receipt.

### 5.4 Costing
Use the selected lot balance for ingredients and moving weighted average for each finished physical SKU under D-07. Batch unit cost is attributable cost divided by actual sellable yield when yield is positive. Define cost basis, deterministic rounding and residual allocation, opening valuation, purchased goods, adjustments, conversion, bundles, voids, and waste before activation. Record a sale line's COGS snapshot in the same transaction as the sale, for walk-in and fulfillment. Returns use the approved void and valuation rules and retain the original snapshot.

Finished-goods receiving uses the actual line total in integer satang. Three units purchased together for 10,000 satang must add exactly 10,000 satang to inventory. Repeated physical SKU lines sum their known costs. Legacy receipts retain the original per-unit cost times quantity. Unknown cost remains distinct from an explicit zero.

#### COGS activation

D-07 records the chosen rollout and business date in Asia/Bangkok, the corresponding effective instant in UTC, and the operator responsible for the opening reconciliation. Verify opening on-hand quantity and valuation by covered SKU, route all subsequent movements through valuation-aware code, and activate snapshot writes before enabling profit reporting. Verify the first covered transaction and reconcile the opening balance and subsequent movements at the cutover.

| Rollout decision | Release implication |
|---|---|
| Approved. Capture COGS from the first production sale | Finish and verify the applicable valuation paths, opening balance, and checkout/fulfillment snapshot writes before offering that stock for sale. Pull this work forward from Phase 5. |
| Unselected alternative. Activate COGS after production sales begin | Permit operational sales and batch costing after the Phase 3 gate. Leave pre-cutover sale COGS unknown and record the covered period explicitly. Publish profit only after the separate COGS gate passes. |

Preserve unknown sale COGS as null, including legacy and pre-cutover sales. A post-cutover sale with missing input cost also remains unknown. Historical snapshots use the value captured at the sale. For mixed known and unknown costs, show coverage and withhold complete-period profit and margin. Label any known-cost subtotal with its scope. Gross margin is `(net revenue - COGS) / net revenue` with undefined margin at zero revenue. Label the cost basis as ingredient-only or fully loaded, and use gross profit terminology.

### 5.5 UI, reporting and permissions
Reuse AppShell, MainMenu, AppTopBar and DashboardClient. Add orders, ingredients, recipes and production pages following existing protected route conventions. Manager-only administration initially. Cashier fulfillment requires an explicit permission under D-06 and all actions and reads enforce their own server-side permissions. Dashboard separates realized revenue, pending orders, production demand, and stock alerts. Report sale activity by sale date, refunds by refund date where applicable, and drawer cash by the attributed shift. Preserve Bangkok date grouping, formula-safe CSV, and explicit over-limit export errors. Keep automated browser coverage for both orientations, pending/error/retry states, keyboard, touch and the default A4 receipt. Physical iPad Safari testing is optional by owner decision.

### 5.6 LINE OA
The Phase 6 test harness uses synthetic events only. It accepts ORDER YYYY-MM-DD HH:mm SKU*quantity with comma-separated additional items, using Bangkok local time and a future pickup. Store only encrypted structured work while queued, then retain the encrypted routing ID separately from the order. The first READY transition enqueues one notification. Repeat READY transitions do not create another notification. The dedicated inactive identity has no POS permissions. The simulation never opens a live LINE connection. See [Phase 6 evidence](DDPOS_BAKERY_PHASE_6.md).

Implementation paths include `app/api/line/webhook/route.ts` and `modules/line/{service,schema,client,signature}.ts`. An approved HTTPS ingress exposes only the webhook endpoint. Verify the signature against the raw request before parsing. Durably record supported events by webhook event ID before acknowledging them. Recover interrupted processing and handle redelivery and out-of-order events without duplicate drafts. Use a narrowly scoped webhook identity with audit attribution. Keep the internal POS and database private.

Record pickup-notification delivery state separately and use the provider's supported retry mechanism for outbound operations. Keep processing bounded and use PostgreSQL for persistent state. Keep secrets in the environment and redact tokens and customer data. Phase 6 starts with order drafts, human confirmation, and pickup notices. D-08 and D-09 cover retention, credentials, ingress, quotas, and launch conditions. [LINE webhook contract](https://developers.line.biz/en/docs/messaging-api/receiving-messages/) · [LINE notification retries](https://developers.line.biz/en/docs/messaging-api/retrying-api-request/)

### 5.7 Optional AI
Separate local process via `modules/ai/` adapter, timeout and manual fallback. Start rules-first; benchmark Thai intent classification, structured extraction and read-only queries. AI may propose drafts but cannot directly confirm orders, modify stock, prices, payments or execute arbitrary SQL. Validate output and permissions server-side; treat customer text as untrusted. Candidate 1.5B–3B Q4 GGUF on GTX 1060 6GB / RAM 24GB; benchmark actual Pascal runtime compatibility and concurrent POS latency. Colab QLoRA and KEV are experiments only; evaluate license, compatibility, dataset privacy, held-out accuracy and abstention before adoption.

## 6. Nonfunctional requirements
- Maintain existing transaction invariants, historical receipts and reports; additive migrations and rollback/recovery plan.
- Every write: authorization, bounded input, audit, transaction and replay protection where applicable.
- Customer data minimization, retention and access policy before LINE launch; no secrets or personal data in logs/training datasets.
- No dependency upgrades without demonstrated need; measure query latency and indexes before optimization.
- Backup and verified restore before production migration; isolated test database only.

## 7. Acceptance criteria
| ID | Criterion |
|---|---|
| AC-01 | Existing walk-in checkout, promotions, bundles, conversion, receiving, adjustment, void, shifts, and receipts pass relevant regression and reconcile with their ledgers. |
| AC-02a | Ingredient receipt replay posts once, returns the original result for an authorized matching retry, and rejects a changed payload. Receipt, ledger, and valuation reconcile. |
| AC-02b | Concurrent production starts with insufficient ingredient stock result in a clean rejection with no partial consumption, movement, cost, or status change. |
| AC-03a | Publishing a recipe revision preserves the prior revision and validates ingredients, quantities, yield, and physical output. |
| AC-03b | A later recipe revision leaves the referenced historical batch and its cost and consumption snapshots unchanged. |
| AC-04 | With expected yield 30 and actual yield 28, exactly 28 sellable units are posted and tied to the batch. Matching retries add zero. Zero yield records loss with no stock or unit cost. Test waste and approved corrections. |
| AC-05 | With on-hand 30 and reserved 12, at most 18 units are consumed by walk-in, adjustment, or conversion. Verify both lock acquisition orders under contention, shared bundle components, the inventory invariant, SKU state changes, and availability reads. |
| AC-06 | Fulfillment creates exactly one linked sale and consumes its own reservations in the same commit. Test duplicate request IDs, different request IDs for one order, changed payload, missing shift, stale quote, rollback, and the approved void outcome. |
| AC-07a | Drafts and eligible future demand have no sales, stock movements, payments, or holds until the approved action applies. Reject invalid or unauthorized transitions. |
| AC-07b | Cancellation and expiry, where enabled, release once. Concurrent release versus fulfillment leaves one valid outcome and reconciled allocations and stock. |
| AC-08a | Sales by sale date, refunds by refund date, and drawer totals by attributed shift reconcile, including Bangkok date boundaries and cross-shift voids. Orders and production demand remain separate from realized sales in UI and CSV. |
| AC-08b | Approved opening balance and cutover reconcile. Covered checkout and fulfillment capture COGS atomically. Historical, pre-cutover, and unresolved costs remain unknown. Mixed coverage, rounding, conversion, bundles, waste, and voids follow the approved policy in reports. |
| AC-09a | Invalid LINE signatures are rejected. Duplicate, out-of-order, and interrupted deliveries leave at most one draft per applicable event and a recoverable processing record. |
| AC-09b | A pickup notice has durable delivery state. Retry of the same supported provider operation avoids duplicate submission and leaves a recoverable or explicitly failed status. |
| AC-10a | Server-side permissions deny unauthorized writes, reads, and exports at each delivered entry point. Verify cashier, manager, and applicable external identity scopes. |
| AC-10b | AI timeout, outage, or disablement leaves manual POS operational. The prototype meets separately approved evaluation thresholds before wider use. |
| AC-11a | An isolated migration and verified restore preserve historical records, receipts, balance and ledger invariants, and the applicable new state. Rehearse application rollback and document the permitted recovery point. |
| AC-11b | Optional by owner decision. Physical iPad Safari UAT is NOT RUN and does not gate acceptance. If performed, cover portrait and landscape, keyboard, touch, cart, dialogs, retry, and the applicable A4 workflow. |

## 8. Store owner decisions

Decisions are open unless explicitly recorded as approved. The named gate requires the owner's recorded decision and the developer's resulting schema, workflow, and test implications. Cash-only sales and the scope exclusions in §9 still apply.

| ID | Decision to record | Needed before |
|---|---|---|
| D-01 | Approved 2026-12-23. Use g/ml at 0.001 precision, whole pieces, total receiving cost, measured opening quantity with actual value, internal lots on receipt, supplier lot and expiry where labelled, and production traceability. | Phase 2 schema and receiving |
| D-02 | Approved actual consumption by lot at start, allocate batch cost to actual sellable output, record waste and audit later corrections. Require every ingredient, allow labelled lots through the Bangkok expiry date, and reject expired lots. Return unused material to its original lot at its issued value with an audited reason during production. Keep waste in batch cost. Zero sellable yield is a loss. No reversal after completion. | Phase 3 batch and output posting |
| D-03 | Approved full allocation only when all stock is available. Until then track demand without holds. Require full allocation for readiness. Manager explicitly accepts late pickup or cancels after the scheduled time. No automatic release. Cashiers and managers can both draft, confirm, allocate and mark READY. Cash at pickup. | Phase 4 order model for decisions that affect drafts and confirmation, and before activation for allocation and pickup rules |
| D-04 | Lock quoted price and promotions through the Bangkok pickup date. After expiry retain holds until price reconfirmation. Quote on confirmation. Changed SKUs or bundle composition require reconfirmation and atomic reallocation. Allow SKU deactivation and bundle changes. Suspend fulfillment and preserve old holds until successful replacement or manager cancellation. | Phase 4 reservations and fulfillment |
| D-05 | Approved 2026-12-24. A manager may cancel before fulfillment and release holds. Only the manager may refund cash and void a fulfilled order after a complete return of resellable goods. Keep the original sale link and never reopen the order. No-show timing remains under D-03. | Phase 4 cancellation rules and before enabling fulfillment |
| D-06 | Both managers and cashiers must use their own open shift for fulfillment. Only the original operator may replay a matching request. | Phase 4 fulfillment |
| D-07 | Capture COGS starting with the first production sale after verified opening balances. Manager verifies physical opening counts and actual values before activation. Use ingredient-only batch cost. For lot use and physical SKU moving weighted average, allocate proportional remaining value in integer satang rounded half up, with the final withdrawal taking the residual. Transfer consumed cost on conversion, sum physical components for bundles and restore original COGS on void. Require actual purchase cost. For positive adjustments and historical voids without COGS use the current average, or require the manager to enter actual total value at zero on hand. | Rollout option before Phase 3 stock is offered for sale, full policy and approved effective instant before COGS activation |
| D-08 | Approved for Phase 4 on 2026-12-24. Use order number and pickup time only. No names, phone numbers or personal data. No real data for AI. Synthetic LINE data only. Encrypt the routing ID and purge seven days after closure. Purge delivery status and event IDs after thirty days. | Before collecting identifiable customer data in Phase 4 or Phase 6 and before any such AI evaluation |
| D-09 | Approved synthetic testing only, one notification on READY. Accept only ORDER with Thai local date/time and SKU*quantity. A dedicated system identity cannot sign in to POS. Keep no raw message. Managers resolve open orders. Retain encrypted routing identifiers through seven days after closure only. Live accounts, secrets, ingress, quotas and launch still require approval. | Phase 6 connectivity and live account use |
| D-10 | AI evaluation data, Thai accuracy and abstention thresholds, target runtime, latency/resource budget, and pilot acceptance. | Phase 7 experiment and any pilot |

## 9. Out of scope
PromptPay, deposits, offline sync, multi-branch, multi-tenant, full accounting ERP, autonomous AI writes, mandatory fine-tuning, architecture rewrite. No source changes authorized by this document alone.
