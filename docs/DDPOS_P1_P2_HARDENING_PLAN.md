# DDPos — P1/P2 Hardening Plan

- Baseline: `main` commit `3ec93b9f4ae8af39629d12419a9aa54ff373a647`
- Mode: BUGFIX / TEST / DOCUMENTATION
- Scope: งาน Hardening ต่อจาก Stabilization Plan เท่านั้น
- Baseline CI: GitHub Actions run `50608270857` — Success ตามผลตรวจครั้งก่อน
- สถานะ: Implementation plan; ยังไม่ได้แก้ source code หรือรัน tests รอบนี้

## 0. Instructions for Coding Agent

- อ่าน global `AGENTS.md`, repository/nested `AGENTS.md`, `.agents/skills`, README, manifests, schema, migrations และ tests ที่เกี่ยวข้องก่อนเริ่ม ตรวจ `git status` และ diff ล่าสุด
- ตรวจ HEAD ปัจจุบันเทียบ baseline; หากมีงานที่แก้แล้วให้ตรวจหลักฐานและไม่ทำซ้ำ
- ใช้ Next.js / Prisma / PostgreSQL และ conventions เดิม; ไม่เพิ่ม dependency โดยไม่มีเหตุผล
- ใช้ regression tests ก่อนแก้ behavior; รักษา RBAC, transaction atomicity, audit trail, idempotency และ backward compatibility
- ใช้ THB integer satang และ Asia/Bangkok ตามระบบเดิม ไม่เพิ่ม PromptPay, split payment, partial refund หรือ multi-store ในงานนี้
- ห้าม commit, push, deploy, reset database หรือแก้งานนอก scope โดยไม่ได้รับอนุญาต

## P1-01 — Out-of-shift refund reconciliation

### Objective

ทำให้เงินคืนที่ Manager ดำเนินการโดยไม่มีกะเปิดสามารถตรวจสอบและกระทบยอดได้ โดยไม่โยนยอดคืนไปยังกะของ Cashier คนอื่นหรือแก้ closing snapshot ย้อนหลัง

### Evidence / impacted files

- `modules/sales/queries.ts` — `voidSale()` ใช้ `voidedInShiftId = null` และ audit channel `OUT_OF_SHIFT_MANAGER` เมื่อผู้คืนเงินไม่มีกะเปิด
- `modules/shifts/service.ts`, `modules/reports/service.ts`, `prisma/schema.prisma`, migrations, relevant report/transaction UI and tests
- ตรวจ `tests/integration/stabilization.test.ts` และ existing void tests ก่อนเพิ่ม coverage

### Policy gate

- [ ] ยืนยันกับเจ้าของร้านว่าเงินคืนนอกกะมาจากเงินสดส่วนใด และใครรับผิดชอบกระทบยอด (เช่น manager cash reserve)
- [ ] หากยังไม่ยืนยัน ห้ามเปลี่ยน policy การอนุญาต Void โดยพลการ; รายงาน BLOCKED เฉพาะส่วนที่ต้องใช้ policy และดำเนินงานทดสอบ/เอกสารที่ไม่ขึ้นกับ policy ต่อได้

### Implementation

- [ ] ตรวจว่าข้อมูล Sale ที่มีอยู่ (`voidedAt`, `voidedById`, `refundConfirmedAt`, `voidedInShiftId`, `totalMinor`) เพียงพอสำหรับ typed refund ledger หรือไม่; prefer query/projection จากข้อมูล authoritative เดิม หากไม่พอจึงเพิ่ม additive schema
- [ ] แสดงรายการ refund นอกกะใน Manager-only reconciliation view/report โดยมี sale/invoice reference, amount, refund timestamp, actor, channel และ reason
- [ ] หากเพิ่ม ledger record ให้มี unique sale/refund reference, FK, audit และบันทึกภายใน transaction เดียวกับ Void/stock restoration; ห้ามนับยอดซ้ำกับ Sale หรือ Shift cash movement
- [ ] แยก sales-date report ออกจาก refund-date cash flow report; ระบุ timezone และความหมายยอดใน UI/CSV อย่างชัดเจน
- [ ] ตรวจข้อมูลย้อนหลัง: ห้ามสมมติแหล่งเงินสดที่ไม่ทราบ; แสดง legacy/unknown attribution ตามหลักฐาน และไม่สร้างเงินคืนย้อนหลังซ้ำ
- [ ] บังคับ RBAC ฝั่ง server; จำกัดช่วงเวลา/จำนวนรายการและป้องกัน CSV formula injection หากมี export

### Acceptance criteria / tests

- [ ] ขาย 400 บาทในกะ A แล้วคืน 400 บาทนอกกะ: snapshot A ไม่เปลี่ยน, กะ B ของพนักงานอื่นไม่ถูกหัก, reconciliation แสดงเงินคืน 400 บาทหนึ่งครั้ง
- [ ] คืนในกะของผู้คืนเงินจริง: ยอดเงินกะนั้นลดตาม net paid amount; ไม่ถูกนับซ้ำใน out-of-shift report
- [ ] ทดสอบ same-shift, cross-shift, no-open-shift, duplicate/concurrent void, discounted sale, refund-date boundary เวลาเที่ยงคืน Bangkok และ authorization
- [ ] หาก transaction ล้มเหลว Sale, refund record (ถ้ามี), inventory และ audit ต้อง rollback พร้อมกัน
- [ ] Migration ทดสอบทั้ง fresh database และข้อมูลเดิม โดยไม่ทำลาย historical receipts

## P1-02 — Concurrency and stock integrity hardening

### Objective

ยืนยัน invariants ของเงินและสต็อกเมื่อหลาย connection ทำงานพร้อมกัน ไม่ถือว่าการใช้ Promise.all เพียงครั้งเดียวพิสูจน์ทุก interleaving

### Impacted files

`modules/sales/service.ts`, `modules/sales/queries.ts`, `modules/shifts/service.ts`, `modules/promotions/service.ts`, `modules/products/service.ts`, `modules/inventory/service.ts`, `modules/inventory/conversion.ts`, `modules/suppliers/service.ts`, `tests/integration/stabilization.test.ts` และ tests ที่เกี่ยวข้อง

### Tasks

- [ ] ตรวจ lock order ที่ใช้จริงในทุก write path (Shift -> Sale -> Product เมื่อเกี่ยวข้อง) และ transaction isolation; ใช้ deterministic product ordering และ bounded retry สำหรับ retryable DB errors เท่านั้น
- [ ] ใช้ PostgreSQL test database และ independent connections; ใช้ transaction barriers/locks ที่ควบคุมได้เพื่อทดสอบทั้งสองลำดับ ไม่พึ่ง sleep อย่างเดียว; กำหนด timeout และ cleanup
- [ ] ทดสอบ Checkout vs Close Shift, Cash Movement vs Close Shift, Void vs Close Shift ทั้งกรณี write ชนะและ close ชนะ; ตรวจ snapshot, attribution และ rollback
- [ ] ทดสอบ simultaneous replay ของ requestId เดียวกันสำหรับ checkout, close และ cash movement: ไม่สร้างผลข้างเคียงซ้ำ; ตรวจ contract ว่าคืนผลเดิมหรือ conflict ที่กู้คืนได้อย่างชัดเจน; payload ต่างกันต้อง conflict
- [ ] ทดสอบหลาย checkout ที่ใช้ component stock ร่วมกัน รวม bundle + standalone SKU; ห้าม stock ติดลบหรือเกิด partial sale
- [ ] ทดสอบ Bundle Configuration vs Checkout, Stock Adjustment, Receiving, Conversion และการสร้าง nested bundle พร้อมกัน; ตรวจ stale component snapshot, การเปลี่ยนชนิด SKU ที่มี stock คงเหลือ และการปิดใช้งาน component
- [ ] ตรวจว่าการเปลี่ยน SKU เป็น virtual bundle ไม่ทำให้ physical stock เดิมหายหรือเกิด phantom stock; หากต้องเปลี่ยน policy ให้ขออนุมัติก่อน
- [ ] ทดสอบ Void หลังแก้ bundle configuration: คืน stock ตาม historical component snapshot ไม่ใช่ configuration ปัจจุบัน; คืนครั้งเดียว
- [ ] หากพบ race จริง ให้เพิ่ม regression test ที่ reproduce ได้และแก้เฉพาะ write paths ที่จำเป็น; ไม่เพิ่ม global lock โดยไม่มีเหตุผล
- [ ] รัน contention test ซ้ำด้วย bounded concurrency (เช่น 2, 5, 10 clients ตามทรัพยากร) บันทึกจำนวนรอบ, conflicts, retries, deadlocks, latency และ invariant failures; ไม่อ้าง production throughput จาก test นี้

### Acceptance criteria

- [ ] ไม่มี negative stock, duplicate payment/refund/movement/audit หรือ partial transaction
- [ ] Closing snapshot รวมธุรกรรมที่ commit ก่อน close ครบ และไม่มีรายการใหม่ผูกกับกะที่ปิดแล้ว
- [ ] Bundle sale ใช้ configuration ที่สอดคล้องกันทั้งราคา, stock deduction และ receipt snapshot; การแก้ configuration ไม่ทำให้คืน stock ผิด
- [ ] Expected business conflicts ถูกจัดการอย่างชัดเจน; ไม่มี unhandled deadlock/timeout ใน scenarios ที่กำหนด
- [ ] Existing regression suite ผ่านโดยไม่ลด security controls หรือแก้ tests ให้ยอมรับผลผิด

## P2-01 — Operations Runbook and recovery invariants

### Impacted files

`docs/OPERATIONS_RUNBOOK.md`, `docs/DATABASE_OPERATIONS.md`, `README.md`, `docs/DDPOS_EXTENSION_ROADMAP.md`, backup/restore verification scripts (เฉพาะหากพบ invariant เดิมใน script)

### Tasks

- [ ] แก้ invariant เดิม `Sale.totalMinor == SUM(SaleItem.lineTotalMinor)` ซึ่งไม่ถูกต้องเมื่อมีส่วนลด ให้เป็น `Sale.totalMinor == SUM(COALESCE(SaleItem.netLineTotalMinor, SaleItem.lineTotalMinor))`
- [ ] ตรวจ gross/discount/net และ Payment invariants ตาม schema จริง: gross = sum gross lines; discount = sum line discounts; net = gross - discount; payment amount = net (สำหรับ CASH-only baseline); cash received - change = net หาก fields รองรับ
- [ ] แยก completed/voided sale จาก cash-flow accounting; Void ไม่ลบ original receipt/payment snapshots
- [ ] ตรวจ stock ledger invariant โดยรวม opening stock movements, receipts, adjustments, conversions, sales และ voids; virtual bundle ไม่ใช่ physical stock; ตรวจ schema/movement semantics ก่อนเขียน SQL
- [ ] เพิ่ม read-only verification queries ที่รายงาน mismatches และ record IDs โดยไม่เปิดเผยข้อมูลลับ; ทดสอบกับ legacy, discounted, bundle และ voided fixtures
- [ ] ปรับ restore checklist ให้ restore ไปยัง `ddpos_restore_verify` ก่อน ตรวจ invariants และ health; ห้าม restore ทับ production ในงานนี้
- [ ] อัปเดตเอกสาร policy refund ที่ได้รับอนุมัติ, limitations, baseline commit และสถานะ verification จริง; ไม่ประกาศ E2E/hardware ผ่านหากยังไม่ได้ทดสอบ

### Acceptance criteria

- [ ] ตัวอย่าง gross 500 บาท discount 100 บาท net 400 บาท ผ่าน recovery check; ข้อมูลที่ยอดผิดถูกตรวจพบ
- [ ] Legacy rows ที่ไม่มี net snapshot ผ่าน fallback ที่ถูกต้อง
- [ ] เอกสารและ scripts ไม่ขัดกัน และไม่แนะนำ destructive commands บน production

## Verification and release gate

- [ ] ตรวจ `TEST_DATABASE_URL` ให้ชี้เฉพาะ isolated `ddpos_test` ก่อน integration/E2E (ชุดทดสอบมี TRUNCATE); ไม่พิมพ์ connection string หรือ secrets
- [ ] ตรวจ package scripts ล่าสุดแล้วรัน `npm ci`, `npm run db:generate`, `npm run lint`, `npx tsc --noEmit`, `npm run test`, migration deploy บน test DB, `npm run test:integration`, `npm run build`
- [ ] รัน `npm run test:e2e` บน isolated environment หากพร้อม; ตรวจ UAT การขาย/คืนเงิน/ปิดกะ/โปรโมชั่น/Bundle และเครื่องพิมพ์จริงแยกต่างหาก
- [ ] ตรวจ dependency audit และ migration compatibility; ไม่ใช้ `npm audit fix --force`
- [ ] ตรวจ final git status/diff และ acceptance criteria ทุกข้อ; รายงานคำสั่งและผลจริง รวมถึง tests ที่ไม่ได้รัน
- [ ] ห้ามประกาศ production-ready จาก CI อย่างเดียว; ต้องผ่าน UAT, backup/restore rehearsal และ policy gate ที่เกี่ยวข้อง

## Required final report

ใช้หัวข้อ Summary / Changed / Verification / Risks & Notes พร้อมสถานะ VERIFIED / NOT RUN / UNAVAILABLE / BLOCKED แยกแต่ละงาน ระบุไฟล์ที่แก้, test cases, migration impact, policy decisions, unresolved findings และหลักฐานจริง

## Notes

แผนนี้อ้างอิงการตรวจ source และ CI ในรอบก่อน ไม่ใช่การยืนยันว่าพบ race ใหม่ทุกกรณี ข้อเสนอ ledger/projection และ concurrency test เป็น hardening; ให้ตรวจหลักฐานก่อนเปลี่ยน architecture. Global Windows AGENTS.md และ E:\AgentSkills ไม่สามารถเข้าถึงจากสภาพแวดล้อมที่จัดทำแผนนี้ได้ ให้ Coding Agent อ่านบนเครื่องจริงก่อนเริ่มงาน
