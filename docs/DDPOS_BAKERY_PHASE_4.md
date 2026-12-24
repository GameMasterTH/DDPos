# Phase 4 verification

Local PostgreSQL 18 rehearsal on ddpos_test only. Orders and reservations remain off by default. No production migration or deployment.

## Draft gate

BAK-040, BAK-041, AC-07a and applicable AC-10a VERIFIED. The initial 8 integration checks passed after making invalid and unauthorized submissions reject asynchronously. An isolated restore after migration 20261224030000 matched 23 tables with nine pending orders, one cancelled draft and no holds. Neither cashier nor manager submits customer identifiers. The draft schema rejects unrecognized fields and past appointments. The UI uses Bangkok time.

## Reservation and fulfillment gate

- BAK-041. State and replay are serialized with a request lock, authenticated actor and payload fingerprint, row lock and revision. Only the manager can approve late collection or cancel. Midnight expires the price, never the stock. The manager reviews on each new pickup day. Quote renewal and replacement allocation share one transaction.
- BAK-042. The checkout transaction computes the same physical expansion as walk-in checkout. It uses a server quote for pickup, requires an operator-owned open shift and excludes only that order's exact holds from the availability calculation. Authorization is repeated in the domain. Duplicate requests return the stored operator-specific result. Full resellable return confirmation is required for linked voids, preserving order, original cost snapshot and sale link.
- BAK-043. Active holds affect all stock decrements and reads independently of feature flags. Products lock in database order before a fresh statement reads committed holds. Stock and price changes alone leave configuration revisions untouched. Migration 20261224040000 records changes to unit, SKU, physical type or eligibility, including temporary deactivation. The application increments the revision on bundle edits. Existing drafts and holds survive. An isolated comparison preserved the original columns of 75 Product records.
- BAK-044. Manager and cashier navigation and the order detail workspace include quote review and own-shift cash collection. Cancel and late approval remain manager-only. The POS and inventory distinguish on hand, reserved and available.
- BAK-045. Concurrent tests use independent connections and observe PostgreSQL blocking before releasing the barrier. The 30 on hand, 12 held fixture exercises a 19-unit withdrawal in both lock orders across checkout, conversion and adjustment. Additional cases cover shift close, duplicate payment, competing cancellation, quote changes and valuation. Read coverage includes SKU scan, bundle parts, stock alerts, receiving and cancellation.
- BAK-046. The first post-reservation restore matched 16 tables, including 12 active, 7 released and 8 consumed holds. Five order reconciliation checks and both stock scripts returned zero rows. With orders on and reservations off, a separate Chromium recovery run verified manager access to 12 held units and release without changing 30 on hand. See OPERATIONS_RUNBOOK.md.

## Final isolated verification

BAK-040–046 VERIFIED for the test environment. AC-01, AC-05, AC-06, AC-07a/b, linked AC-08b, AC-10a and AC-11a were exercised with synthetic data. Before migration 15 the suite passed 174 integration and 92 unit tests, with six Chromium shell and order checks and one separate recovery check. Migration 15 adds order channel, accepted quote history and per-line allocation attribution. The targeted order, locking and availability suites then passed 28/28. The restored copy matched 17 compared tables with nine active, eleven released and six consumed holds. All three reconciliation scripts returned no discrepancies. Historical replaced allocations without sufficient source data have no invented component history. No production rollout was performed.
