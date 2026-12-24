# Phase 5 verification

BAK-050–053 VERIFIED in the isolated environment. AC-08a, AC-08b and AC-10a passed. AC-11a uses Phase 3 and 4 rehearsals. No additional Phase 5 schema migration.

- The dashboard separates sale and refund events from current orders, production and available stock. Search by order number and scoped order notifications require order access.
- Activity reports and CSV group by Bangkok day and by the actual drawer. A legacy void lacking refund confirmation is displayed without drawer attribution. The original status breakdown remains separate. Operational demand includes confirmed orders with and without allocations, plus drafts and READY orders.
- The cross-midnight test sold at 16:59:59.999 UTC and refunded at 17:00 UTC in a different shift. A 101 satang opening over three units yielded 34 satang COGS and 66 satang profit on 100 satang revenue. The refund reversed both. Zero net revenue had no margin. Mixed costs suppressed profit and margin.
- 93 unit checks, 10 targeted integration checks and one mobile Chromium scenario passed. Browser coverage included a real checkout and void on test data, a legacy receipt, order search, notification, stock, CSV download and cashier denial. Tests also cover CSV formula protection and exact row limits. PostgreSQL client concurrent-query deprecation warning remains under observation.
