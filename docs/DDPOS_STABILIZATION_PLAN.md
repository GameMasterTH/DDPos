# DDPos — Stabilization & Correctness Plan

## Objective
แก้ความถูกต้องของระบบเงินสด สต็อก และรายงานก่อน Production โดยรักษา single-store, CASH-only และ backward compatibility

Baseline: `GameMasterTH/DDPos`, commit `91358ab24a2429b3262ec53e35dff922c7f479a4` (CI success ตามผลตรวจครั้งก่อน) ให้ตรวจ HEAD ล่าสุดก่อนลงมือ เพราะไฟล์อาจเปลี่ยนแล้ว

## Agent instructions
- อ่าน AGENTS.md ทุกระดับที่เกี่ยวข้อง, global AGENTS.md และ project skills ก่อนแก้ไข ตรวจ git status/diff และรักษางานเดิมของผู้ใช้
- ตรวจ schema, migrations, services, UI, tests และ CI ก่อนแก้ ใช้ TDD สำหรับ regression ที่ทำซ้ำได้
- ห้ามเพิ่ม payment method, เปลี่ยน stack, refactor นอกขอบเขต หรือ commit/push/deploy โดยไม่ได้รับอนุญาต
- ทุกการเปลี่ยนแปลงด้านเงินและสต็อกต้องรักษา transaction atomicity, RBAC, audit trail และ idempotency

## P0 — Shift concurrency and cash integrity

Relevant: `modules/shifts/service.ts`, `modules/sales/service.ts`, `modules/sales/queries.ts`, shift integration tests.

### Tasks
- [ ] ตรวจ race ระหว่าง checkout, close shift, cash movement และ void/refund โดยใช้ PostgreSQL จริงและ independent connections
- [ ] ใช้ shared locking protocol เช่น SELECT FOR UPDATE บน Shift row ภายใน transaction ทุกเส้นทางที่เปลี่ยนยอดกะ ตรวจ status หลังได้ lock และกำหนด lock ordering ร่วมกับ Sale/Product เพื่อป้องกัน deadlock
- [ ] คำนวณ closing snapshot หลังได้ lock และก่อน commit; ห้ามมีรายการเงินสดใหม่ผูกกับกะที่ปิดแล้ว
- [ ] ตรวจ closeRequestId replay ให้ผูกกับ actor, shiftId และ canonical payload; payload ต่างกันต้อง conflict; retry เดิมต้องไม่สร้าง audit ซ้ำ
- [ ] ตรวจ cash movement retry/double submission และเพิ่ม idempotency หากยังไม่มี

### Acceptance criteria
- [ ] Checkout ชนะก่อน close: ยอดขายรวมอยู่ใน closing snapshot
- [ ] Close ชนะก่อน checkout: checkout ที่ต้องใช้กะถูกปฏิเสธโดยไม่มี Sale/Payment/InventoryMovement ค้าง
- [ ] Cash movement และ refund ที่แข่งกับ close ไม่ทำให้ closing snapshot ผิด
- [ ] Concurrent close และ retry ไม่สร้างผลข้างเคียงซ้ำ
- [ ] Existing checkout, stock guard และ authorization tests ยังผ่าน

## P0 — Reports: net revenue and date correctness

Relevant: `modules/reports/service.ts`, report UI/CSV และ integration tests.

### Tasks
- [ ] แก้รายงานรายสินค้าและหมวดสินค้าให้ใช้ `SUM(COALESCE(si."netLineTotalMinor", si."lineTotalMinor"))` หาก schema ยังคงเดิม; รักษา compatibility กับ historical sales
- [ ] ตรวจ gross/discount/net definitions ให้ชัดเจนและสอดคล้องกับ Sale, Payment, UI และ CSV; ไม่หักส่วนลดซ้ำ
- [ ] ตรวจการ group วันตาม Asia/Bangkok: หาก createdAt เป็น timestamp without time zone ที่เก็บ UTC ให้แปลงจาก UTC ไป Asia/Bangkok อย่างถูกต้องก่อนจัดกลุ่ม; ยืนยันชนิด column จริงก่อนแก้
- [ ] ตรวจ report consistency ระหว่างหลาย queries เมื่อมี concurrent writes; ใช้ consistent read snapshot หากจำเป็น
- [ ] แยกความหมาย sales-date report กับ refund-date cash flow report; ห้ามเปลี่ยนนิยามเดิมโดยไม่ระบุ

### Acceptance criteria
- [ ] สินค้าราคา 100 บาท ซื้อ 5 ชิ้น Buy 4 Get 1: gross 500, discount 100, net 400 บาท; รายงานสินค้า/หมวด/ยอดรวม/CSV ตรงกัน (เมื่อไม่มี limit ตัดรายการ)
- [ ] ทดสอบ percentage discount, rounding, หลาย SKU, bundle, void และ historical rows ที่ไม่มี netLineTotalMinor
- [ ] ทดสอบก่อนและหลังเที่ยงคืน Bangkok และช่วงวันที่รายงาน
- [ ] ยอดเงินใช้ integer satang ตลอด

## P1 — Void/refund reconciliation

Relevant: `modules/sales/queries.ts`, `modules/shifts/service.ts`, tests.

- [ ] รักษาหลัก cash flow: opening cash + original cash receipts - actual cash refunds + cash in - cash out; การรวม sale ที่ void แล้วในกะรับเงินเดิมไม่ใช่ bug โดยตัวมันเอง
- [ ] กำหนดกะที่จ่ายเงินคืนจริงอย่างชัดเจน; ห้ามเดากะจาก cashier เดิมหากไม่ใช่ลิ้นชักที่จ่ายเงินจริง
- [ ] หากไม่มีกะเปิด ให้ยืนยัน policy กับเจ้าของร้านก่อนเลือกว่าจะปฏิเสธ refund หรือบันทึกช่องทาง reconciliation แยก; ห้ามทำเงินคืนหายจาก audit
- [ ] ทดสอบ same-shift, cross-shift, no-open-shift, duplicate void, concurrent void/close และ refund ตาม net paid amount
- [ ] ตัวอย่าง: กะ A รับ 400 บาทและปิดแล้ว กะ B คืน 400 บาท; A snapshot ไม่เปลี่ยน B ลด 400 บาท และคืนสต็อกครบครั้งเดียว

## P1 — Bundle availability and invariants (additional static-review follow-up)

Relevant: `modules/promotions/service.ts`, `modules/products/service.ts`, `modules/sales/service.ts`, `components/pos/PosClient.tsx`.

- [ ] ตรวจว่า virtual bundle ที่ stockQty = 0 แต่ components มีสต็อกสามารถเลือกขายจาก UI ได้จริง; คำนวณ availability จาก min(floor(componentStock/componentQty)) และคง server-side stock guard
- [ ] ป้องกัน nested bundle ทั้งสองทิศทาง รวมถึงการเปลี่ยน SKU ที่เป็น component อยู่แล้วให้กลายเป็น bundle และ concurrent configuration changes
- [ ] ตรวจ policy สำหรับ inactive components และการรับ/ปรับ/แปลง stock ของ virtual SKU; ไม่สร้าง phantom stock
- [ ] ทดสอบ bundle และ component ใน cart เดียวกัน, insufficient shared stock, concurrent checkout และ void จาก historical component snapshot

## P2 — Documentation
- [ ] อัปเดต README ให้ใช้ชื่อ DDPos และอธิบาย features ที่มีจริง, setup, migration, test commands, backup/restore และข้อจำกัด CASH-only
- [ ] อัปเดต `docs/DDPOS_EXTENSION_ROADMAP.md` ตามหลักฐาน implementation/test; ไม่ mark done เพียงเพราะมี schema หรือ UI
- [ ] Barcode แยกจาก SKU เป็น optional backlog ไม่ใช่ release blocker เว้นแต่เจ้าของร้านกำหนด

## Verification and release gate
- [ ] ตรวจ package scripts และ CI workflow แล้วรัน lint, typecheck, unit tests, PostgreSQL integration tests, E2E ที่เกี่ยวข้อง และ production build ตามคำสั่งจริงของ repo
- [ ] ใช้ฐานข้อมูลทดสอบแยกเท่านั้น โดยเฉพาะ tests ที่ TRUNCATE ตาราง
- [ ] ตรวจ migration บนฐานข้อมูลทดสอบและ historical data หากมี schema changes
- [ ] ตรวจ final git diff/status, scope, security, compatibility และ acceptance criteria ทุกข้อ
- [ ] รายงาน Summary / Changed / Verification / Risks & Notes พร้อมสถานะ VERIFIED / NOT RUN / UNAVAILABLE / BLOCKED และหลักฐานคำสั่งจริง
- [ ] ห้ามอ้าง production readiness จนกว่า P0 ผ่านและ P1 ที่เกี่ยวกับเงิน/สต็อกได้รับการแก้หรือมี policy ที่ยืนยันแล้ว; ทดสอบเครื่องพิมพ์และ workflow ร้านจริงแยกต่างหาก

## Review limitations
เอกสารนี้อ้างอิง static review และ CI metadata ครั้งก่อน ไม่ได้ reproduce race หรือรัน tests ใหม่ในรอบสร้างเอกสารนี้ ข้อเสนอ bundle/date เป็นประเด็นเพิ่มเติมที่ต้องตรวจยืนยันก่อนแก้ ไม่ใช่ผลทดสอบที่ยืนยันแล้ว ไม่สามารถเข้าถึง Windows global AGENTS.md และ E:\\AgentSkills จาก environment นี้ ให้ coding agent บนเครื่องเจ้าของ repo อ่านเองก่อนเริ่มงาน
