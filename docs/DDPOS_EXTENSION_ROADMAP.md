# DDPos — Post-MVP Extension Roadmap

> **สถานะ:** PLAN ONLY · **Revision:** 1.2 — Refined Dependencies, Codebase Seams & Owner Decisions · **วันที่:** 20 ธันวาคม 2026 · **Repository:** https://github.com/GameMasterTH/DDPos  
> **Baseline ที่ตรวจ:** `main` HEAD `f5d4f3c92c9c377f9ce3468c4e32e036fdbd01be` (ยืนยันบน local workspace แล้ว; Core MVP `DDPOS-001`..`DDPOS-007` ผ่าน UAT ครบแล้ว)  
> **ขอบเขต:** ต่อยอด DDPos จาก Marvelle Core MVP; นำแนวคิดธุรกิจจาก Tiny Bakery POS มาต่อยอดโดยไม่คัดลอกโค้ด และไม่แก้ Repository ในแผนนี้

## 0. วัตถุประสงค์และหลักการ

ขยาย DDPos จาก **single-store, cash-only Core MVP** ไปสู่ POS ที่สะดวกสำหรับพนักงานหน้าร้าน ตรวจสอบยอดและสต็อกได้ง่ายขึ้น รองรับการดำเนินงานประจำวันโดยยังคงรักษา correctness, security, transactional integrity และ backward compatibility

**หลักตัดสินใจ**

1. ปรับปรุงจาก codebase จริง; ไม่สร้างโมดูลใหม่ซ้ำกับสิ่งที่มีอยู่
2. ใช้ Next.js 16 App Router + React 19 + TypeScript + PostgreSQL + Prisma 7 เป็นแกน; เพิ่ม dependency เท่าที่จำเป็น
3. Server เป็นแหล่งจริงสำหรับราคา สต็อก สิทธิ์ และผลการชำระเงิน; ทุก write มี validation, RBAC และ audit ที่เหมาะสม
4. เก็บเงินเป็น **integer satang** และใช้ `Asia/Bangkok` ตาม baseline; ห้ามใช้ floating point ในการคำนวณธุรกรรม
5. ใช้ **single-store / single-database modular monolith** ต่อไป; หลีกเลี่ยง SaaS, multi-tenant และ microservices ก่อนมีเหตุผลเชิงธุรกิจ
6. Migration ทุกชุดต้องตรวจ backward compatibility และเส้นทางกู้คืน; ห้ามลบข้อมูลซื้อขายหรือสร้างรายการขายย้อนหลังโดยพลการ
7. ทำงานทีละ Phase; แต่ละ Phase ต้องผ่าน Exit Gate ก่อนเริ่มขั้นถัดไป

## 1. ผลตรวจ Baseline ปัจจุบัน

หลักฐานจาก `README.md`, `package.json`, `prisma/schema.prisma`, `modules/*`, `components/*` และ `tests/*` บน GitHub ณ tree ข้างต้น:

| รายการ | สิ่งที่ตรวจพบในโค้ด | สถานะสำหรับแผน |
|---|---|---|
| Auth / RBAC | Custom sessions; `MANAGER` / `CASHIER`; server-side permission checks | **มีแล้ว**; ทดสอบ regressions ต่อเนื่อง |
| Database | PostgreSQL + Prisma; migration/role separation และ backup scripts | **มีแล้ว**; ตรวจ deployment/restore จริงก่อนใช้งาน |
| Products | CRUD, SKU, category เป็นข้อความ, search, pagination, deactivate | **มีแล้ว**; ยังไม่มี structured category / barcode |
| Inventory | Stock adjustments + immutable-ish movement history + audit | **มีแล้ว**; ยังไม่มี purchase receiving / supplier |
| Sales | Cash-only atomic checkout; idempotency; stock guard; receipt snapshot | **มีแล้ว**; ขยาย payment method อย่างระวัง |
| Transaction history | Filters, receipt reprint, manager-only void | **มีแล้ว**; ยังไม่ใช่ partial return/refund |
| Dashboard | Current sales/order/product metrics จาก DB | **มีแล้ว**; ยังไม่มีรายงานตามงวดหรือ export |
| Settings | Store details/receipt footer; user management | **มีแล้ว**; เพิ่มค่าตั้งแต่ละฟีเจอร์เมื่อจำเป็น |
| Tests | Unit / PostgreSQL integration / Playwright E2E paths | **มีโครงสร้างแล้ว**; ไม่ได้รันในรอบนี้ |
| Offline / multi-store | ไม่พบ implementation | **อยู่นอก Phase แรก** |

**คำเตือนหลักฐาน:** การมี source/test file ไม่เท่ากับยืนยันว่ารันผ่านบนเครื่องของผู้ใช้; phase แรกจึงบังคับ baseline checks และ restore rehearsal

## 2. ลำดับความสำคัญ (แนะนำ)

| ลำดับ | Phase | ความสำคัญ | ผลลัพธ์ |
|---|---|---|---|
| 0 | Stability & Operations Gate | **P0** | ยืนยัน Core MVP ไม่ถดถอย พร้อม backup/observability/CI |
| 1 | Cashier UX & Product Discovery | **P1** | ค้น/สแกน/เลือกสินค้าและคิดเงินเร็วขึ้น |
| 2 | Thermal Receipt & Printing | **P1** | รองรับใบเสร็จความร้อนและ reprint ที่ใช้งานจริง |
| 3 | Payment Methods & Reconciliation | **P1** | เงินสด + ช่องทางที่ยืนยันแบบ manual ได้อย่างถูกต้อง |
| 4 | Cashier Shift & Cash Drawer | **P1** | เปิด/ปิดกะ ตรวจยอดเงินสด ค้นหาส่วนต่าง |
| 5 | Sales Reports & Export | **P2** | รายงานยอดขายรายวัน/สินค้า/พนักงาน และ CSV |
| 6 | Supplier & Stock Receiving | **P2** | รับสินค้าเข้าแบบมีเอกสาร สต็อกตรวจย้อนกลับได้ |
| 7 | Product Units, Variants & Conversion | **P2** | ขายทั้งก้อนและแบ่งชิ้นโดยสต็อกไม่ซ้ำ |
| 8 | Promotions & Bundles | **P2** | ซื้อ 4 แถม 1 และชุดสินค้า |
| 9 | Advanced Sales (optional) | **P3** | ส่วนลด/คืนสินค้าบางรายการ/ลูกค้าเมื่อมี requirement ชัดเจน |

> **แนะนำให้ส่งมอบ:** Phase 0 → 1 → 2 → 3 → 4 → 5 → 6; Phase 7 → 8 เป็นงานต่อยอดจาก Tiny; Phase 9 ใช้ backlog ไม่ใช่ข้อบังคับในการเปิดใช้งานร้านเดียว

---

## Phase 0 — Stability & Operations Gate (**P0**)

### เป้าหมาย

ล็อกความถูกต้องและพร้อมดูแล Core MVP ก่อนเพิ่มขอบเขตธุรกรรม

### Task Checklist (กระชับเฉพาะสิ่งที่ยังไม่มีจริงหลัง Core MVP UAT)

- [ ] อ่าน `AGENTS.md` และเอกสาร Next.js ที่ repo ระบุ; ตรวจ local Git status/diff และทบทวน `docs/MARVELLE_POS_DEVELOPMENT_PLAN.md`
- [ ] ยืนยันเวอร์ชันที่ติดตั้งจริง (`npm ci`, Prisma generate, migrations) และบันทึก commit SHA baseline; **ห้ามอัปเกรด `prisma` / `@prisma/client` / `@prisma/adapter-pg` ข้ามจาก `7.10.1`** (อ้างอิง Brain Note `f345dadd`: npm `latest` ชี้ไปที่ `8.0.0-rc.45`)
- [ ] ตรวจความสอดคล้องของชื่อผลิตภัณฑ์: README, metadata, receipt default, page title, env/example; เปลี่ยนเฉพาะ branding ที่ได้รับอนุมัติ โดย **ไม่แก้ historical sale snapshots**
- [ ] รัน regression suite ล่าสุด (`lint`, `tsc`, `test`, `test:integration`, `test:e2e`, `build`, `npm audit`) และเก็บรายงานผลจริง
- [ ] เพิ่ม `.github/workflows/` CI ที่รันโดยใช้ **isolated PostgreSQL test database**; ห้ามใช้ development/production DB หรือ shared DB
- [ ] บันทึกข้อจำกัด security ที่ยอมรับใน single-process self-host (เช่น `lib/server/rate-limit.ts` ใช้ in-memory `Map` ที่รีเซ็ตเมื่อ restart) และตรวจ logs/healthcheck ไม่เผยข้อมูลลับ พร้อม operation runbook
- [ ] กำหนด target terminal/browser และ LAN/Tailscale policy (ยืนยันแล้ว: ใช้ A4 เป็นค่าเริ่มต้นเพราะยังไม่มีเครื่องพิมพ์ความร้อน และคง CASH-only ยังไม่เปิด PromptPay/โอนเงิน)

### Acceptance / Exit Gate

- [ ] Test suite ผ่านทั้งหมดบนเครื่อง/CI ที่กำหนด หรือระบุ blockers พร้อมเจ้าของปัญหา
- [ ] Restore จาก dump ลง DB แยกสำเร็จ พร้อมผลตรวจ data invariants
- [ ] ไม่พบช่องทางที่ Cashier อ่านหรือแก้ข้อมูลเฉพาะ Manager
- [ ] Checkout duplicate/concurrent ไม่มี double sale หรือ negative stock
- [ ] ไม่มี breaking schema change ที่ไม่ได้เตรียม rollback/forward fix

### Affected areas (ตรวจว่ามีอยู่จริงก่อนแก้)

`tests/`, `lib/server/`, `modules/sales/`, `prisma/`, `scripts/`, `.github/workflows/` (เพิ่มถ้ายังไม่มี), `docs/`

---

## Phase 1 — Cashier UX & Product Discovery (**P1**)

### Scope

- [ ] เพิ่ม category filters และจัดหมวดสินค้าให้ใช้ง่าย; เริ่มด้วย category string เดิมก่อนตัดสินใจ normalize เป็น `Category` table
- [ ] รองรับ barcode/SKU input จาก USB scanner แบบ keyboard-wedge; ค้นด้วย SKU/Barcode ที่ server เชื่อถือได้
- [ ] ถ้าต้องเพิ่ม `Product.barcode` ให้ใช้ nullable unique (ตามข้อกำหนดข้อมูลจริง) ตรวจ normalization และ duplicate policy
- [ ] เพิ่ม cart ergonomics: แสดงจำนวน/ราคา/สต็อกชัดเจน, keyboard shortcuts ที่ไม่ชนกับ browser, confirmation เมื่อทิ้ง cart
- [ ] เพิ่ม loading/empty/error states และ layout ที่เหมาะกับจอคิดเงินและแท็บเล็ต โดยไม่บังคับ redesign ทั้งระบบ
- [ ] ปรับปรุงการ refresh availability/price ขณะ checkout พร้อมกติกาคืนค่าเมื่อ PRICE_CHANGED / OUT_OF_STOCK
- [ ] กำหนด product image เป็น **optional**; ถ้าต้องมี ให้เลือก storage strategy, content-type/size validation, access policy และ image sanitation ก่อนเพิ่ม upload

### Acceptance / Exit Gate

- [ ] ค้นด้วยชื่อ, SKU และ barcode (เมื่อเปิดฟีเจอร์) ได้ถูกต้อง
- [ ] สแกนซ้ำเพิ่ม quantity แต่ไม่ข้าม stock guard; สินค้าปิดขายไม่สามารถ checkout
- [ ] Refresh/keyboard interaction ไม่สร้าง duplicate checkout
- [ ] E2E ครอบคลุม scanner-like input, low stock, empty cart และ changed price

**Dependencies:** Phase 0; `components/pos/PosClient.tsx`, `modules/products/`, `prisma/schema.prisma` (เฉพาะถ้าต้องปรับ)

---

## Phase 2 — Thermal Receipt & Printing (**P1**)

### Scope

- [ ] เพิ่ม print layouts สำหรับ 58mm/80mm เป็นตัวเลือกเสริม โดย **คง A4 เป็นค่าเริ่มต้น** (เจ้าของร้านยืนยันว่ายังไม่มีเครื่องพิมพ์ความร้อนจริงในตอนนี้)
- [ ] รองรับ logo/ที่อยู่/เบอร์ติดต่อ เฉพาะข้อมูลที่อนุญาตและมีจริง; สแนปช็อตในใบเสร็จเก่ายังคงเดิม
- [ ] ควบคุม line wrapping, paper cut margins, long SKU, many items, Thai glyphs, printer DPI ผ่าน CSS print ที่ทดสอบจริง
- [ ] เพิ่ม prop `isReprint` ใน `components/pos/ReceiptModal.tsx` ให้ Reprint มีเลข invoice/date/cashier/วิธีชำระเงินตรงกับ snapshot และระบุ 'สำเนา' ตาม requirement ร้าน
- [ ] แยก print preview และการสั่ง browser print; อย่าอ้างว่าพิมพ์สำเร็จโดยอาศัย `window.print()`
- [ ] ออกแบบการตั้งค่าขนาดกระดาษเป็น Store/Terminal preference โดยไม่ทำให้ receipt record เปลี่ยน

### Acceptance / Exit Gate

- [ ] ใบเสร็จและสำเนาแสดงยอดรับ-เงินทอน/ยอดชำระตรงกับ database
- [ ] ทดสอบ print CSS บน browser ที่ใช้จริง พร้อมตัวอย่าง 1, 20 และ 100 รายการ
- [ ] ถ้าไม่มีเครื่องพิมพ์จริง ให้ mark hardware verification เป็น BLOCKED ไม่ถือว่าทดสอบผ่าน

**Dependencies:** Phase 0; `components/pos/ReceiptModal.tsx`, `app/globals.css`, `modules/settings/`

---

## Phase 3 — Payment Methods & Reconciliation (**P1 — Deferred / CASH-Only Until Approved**)

> **สถานะตามการยืนยันเจ้าของร้าน:** ยังไม่ต้องการเปิดรับโอนเงิน / PromptPay ในรอบนี้ ให้คง `CASH` เป็นช่องทางเดียวไปก่อน และแยก Phase 4 (Shift) ไม่ให้ถูกบล็อกโดย Phase 3

### Scope

- [ ] เก็บ `CASH` เดิมให้ทำงานได้ก่อนเพิ่ม `BANK_TRANSFER` / `PROMPTPAY_QR_MANUAL` เมื่อเจ้าของร้านพร้อมเปิดใช้
- [ ] ตัดสินใจระหว่าง **one-payment-per-sale** กับ **split tender** ก่อนออกแบบ migration; เฟสนี้เริ่ม single method per sale เพื่อคุมความซับซ้อน
- [ ] แยกความหมาย `payment method`, `payment status`, `amount received`, `change`, `external reference` ให้ชัดเจน; เปลี่ยน `ReceiptDTO.payment.method` จาก literal `"CASH"` เป็น `PaymentMethod` enum; ห้าม mark paid จากการแสดง QR เพียงอย่างเดียว
- [ ] สำหรับ QR แบบ manual ต้องมี step ให้พนักงานตรวจสอบยอดรับเงินจริงและกดยืนยัน; แสดงชัดว่าไม่ใช่การ verify bank webhook
- [ ] อัปเดต `computeCheckoutFingerprint` แบบ **versioned / backward-compatible** ให้ครอบคลุม payment type/amount โดยไม่ทำลาย retry/tests ของ `CASH` เดิม
- [ ] เพิ่ม payment reversal rules สำหรับ VOID: เพิ่ม `refundMethod` (`PaymentMethod?`) บน `Sale` (หรือ `PaymentReversal`) บันทึกว่าคืนเงินสด/คืนเงินโอนแบบใดและใครยืนยัน; ไม่กล่าวอ้างคืนเงินอัตโนมัติ
- [ ] เมื่อขยาย `PaymentMethod` enum ให้รองรับอ่านข้อมูล CASH เก่าและ migration แบบ additive; เพิ่ม enum status อย่างระมัดระวัง
- [ ] ทดสอบ mismatch/duplicate payment reference, validation, concurrent checkout และ double confirmation

### Acceptance / Exit Gate

- [ ] เงินสดเดิม/ใบเสร็จเก่าไม่เปลี่ยนความหมายและยัง reprint ได้
- [ ] QR/โอน manual ไม่ถูกบันทึกว่าได้รับเงินโดยไม่มีหลักฐาน/การยืนยันตาม workflow
- [ ] Payment data reconcile กับ sale totals ได้; VOID เป็น audit trail ไม่ใช่การลบ payment
- [ ] Integration tests ยืนยัน rollback ทั้งชุดเมื่อบันทึก payment ไม่สำเร็จ

**Decision gate:** หากต้องการ QR ที่ตรวจรับเงินอัตโนมัติ ต้องเลือก provider, contract, webhook signature verification, replay protection และ refund policy แยกเป็นอีก Phase; **ไม่อยู่ใน Scope นี้**

---

## Phase 4 — Cashier Shift & Cash Drawer (**P1**)

### Scope

- [ ] เพิ่ม `Shift` สำหรับ cashier/terminal: open, starting cash, close, counted cash, expected cash, difference
- [ ] ผูก sale กับ shift แบบ server-side (`Sale.shiftId`); เพิ่ม `Sale.voidedInShiftId` เพื่อบันทึกกะที่จ่ายเงินสดคืนจริงกรณี void ข้ามกะ; กำหนดว่า Manager ขายได้โดยไม่มี shift หรือไม่ **ก่อน implement**
- [ ] เก็บ `CashMovement` (cash in/out) พร้อม reason, actor, timestamp; กันการแก้ประวัติหลังปิดกะ
- [ ] กำหนด one-open-shift-per-cashier-or-terminal โดยมี unique/partial-index constraint ตามกติกาจริง
- [ ] ตัดสินใจว่า VOID/Refund ที่เกิดข้ามกะจะไปกระทบ shift ใด (ใช้ `voidedInShiftId` + ตรวจ `refundMethod === CASH` เมื่อ Phase 3 เปิดใช้); แยก cash movement จากยอด gross sales
- [ ] เพิ่ม shift summary สำหรับ Manager พร้อม audit การแก้ reconciliation หรือ manual override
- [ ] ใช้ transaction + idempotency สำหรับเปิด/ปิดกะ และป้องกัน double close

### Acceptance / Exit Gate

- [ ] ยอด expected cash = opening float + cash sales - confirmed cash refunds + cash in - cash out ภายใต้กติกาที่กำหนด
- [ ] กะที่ปิดแล้วแก้ยอดย้อนหลังไม่ได้; ทำ correction ผ่าน audit event เท่านั้น
- [ ] ทดสอบ 2 devices / concurrent close / cross-shift void และการข้ามวันใน `Asia/Bangkok`

**Dependencies:** Phase 0 (ทำงานบน CASH-only ได้ทันทีโดยไม่ต้องรอ Phase 3; เมื่อเปิดใช้ Phase 3 ค่อยขยาย summary แยกตาม payment method); `modules/shifts/` (ใหม่), `prisma/schema.prisma`, `app/(protected)/`

---

## Phase 5 — Sales Reports & Export (**P2**)

### Scope

- [ ] รายงาน gross sales, completed, voided, net sales โดยนิยามชัด; หลีกเลี่ยงการนับเงินรับเป็นรายได้ซ้ำ
- [ ] รายงานช่วงวัน, รายสินค้า, รายหมวด, รายพนักงาน, รายวิธีชำระ และรายกะ (เมื่อ Phase 4 พร้อม)
- [ ] ใช้ range UTC ที่คำนวณจาก `Asia/Bangkok`; ใช้ pagination/aggregation ที่ DB และตรวจ index ตาม `EXPLAIN`
- [ ] Export CSV แบบ streaming หรือ bounded ตามขนาด พร้อม UTF-8 BOM เมื่อจำเป็นสำหรับ Excel ภาษาไทย
- [ ] ป้องกัน CSV formula injection ในข้อความจากผู้ใช้; escape values และ authorize export ฝั่ง server
- [ ] ระบุ export schema/version และ metric definitions ในเอกสาร; ห้ามส่ง password hashes, session tokens, secret metadata
- [ ] หากมีความต้องการ PDF/Excel จริง จึงค่อยเลือก library/format หลังทราบตัวอย่างรายงาน

### Acceptance / Exit Gate

- [ ] รายงาน reconcilable กับรายการขายและ payment (รวม void/refund) ภายใต้ช่วงเวลาเดียวกัน
- [ ] ผู้ไม่มีสิทธิ์ report/export ได้ response ที่ปฏิเสธจาก server
- [ ] โหลดหน้ารายงานไม่ query unbounded; test timezone boundary และ CSV injection

**Dependencies:** Phase 3/4 สำหรับ report ตาม payment/shift; `modules/reports/` (ใหม่), `app/(protected)/reports/` (ใหม่)

---

## Phase 6 — Supplier & Stock Receiving (**P2**)

### Scope

- [ ] เพิ่ม supplier directory (ข้อมูลขั้นต่ำ) และเอกสารรับสินค้า `StockReceipt` + `StockReceiptItem`
- [ ] รองรับ draft → received/cancelled; เมื่อรับจริงจึงเพิ่ม stock และสร้าง `InventoryMovement` ใน transaction เดียวกัน
- [ ] ห้ามแก้ receipt ที่ posted แล้ว; correction ผ่าน compensating movement/เอกสารที่อ้างอิงต้นฉบับ
- [ ] รองรับ cost price เฉพาะเมื่อมีวัตถุประสงค์รายงานกำไร; อย่าเอา purchase cost ไปแทน retail price
- [ ] ป้องกันเลขเอกสารซ้ำด้วย unique constraint และ idempotency สำหรับ submit
- [ ] เพิ่ม low-stock reorder list แบบ query ก่อน; supplier-order workflow เป็น optional phase ถัดไป

### Acceptance / Exit Gate

- [ ] Stock after receipt = stock before + posted receipt units; ทุกรายการมี movement/audit
- [ ] รับสินค้าซ้ำด้วย idempotency key ไม่เพิ่มสต็อกซ้ำ
- [ ] ไม่เปลี่ยน historical sale cost/price snapshots โดยพลการ

**Dependencies:** Phase 0/1; `modules/inventory/`, `modules/suppliers/` (ใหม่), `prisma/`

---

## Phase 7 — Product Units, Variants & Inventory Conversion (**P2**)

### ที่มาและขอบเขต

นำแนวคิดขายเค้กเป็นชิ้นจาก Tiny มาประยุกต์กับ DDPos; Unit of Measure, Variants และ Conversion เป็นข้อเสนอออกแบบเพิ่มเติม ไม่ใช่การยืนยันว่า Tiny มีระบบเหล่านี้ครบถ้วน ใช้ได้กับร้านทั่วไป เช่น ก้อน/ชิ้น/กล่อง/แพ็ก

- [ ] ยืนยันรูปแบบธุรกิจ: ขายทั้งก้อนหรือแบ่งชิ้นจริง, จำนวนชิ้นต่อก้อน, ราคาแยก SKU และการจัดการเศษ/ของเสีย
- [ ] เพิ่มหน่วยนับและ variant grouping แบบ optional; คง Product เป็น sellable SKU และ stockQty เป็นจำนวนเต็มของ SKU นั้น ไม่สร้าง stock ซ้ำใน parent group
- [ ] เพิ่ม conversion rule ระหว่าง SKU (เช่น 1 ก้อน → 8 ชิ้น) พร้อม version, active flag และ positive integer ratio; ห้ามแปลงย้อนกลับอัตโนมัติ
- [ ] เพิ่ม StockConversion และรายการ input/output พร้อม requestId unique, fingerprint, actor, rule snapshot และเหตุผล; ใช้ InventoryMovement เดิมเป็น ledger
- [ ] Manager ยืนยันการแบ่งสินค้าจริง; transaction เดียวลด SKU ต้นทางและเพิ่ม SKU ปลายทาง พร้อม movement/audit; lock/update ตามลำดับ SKU และ conditional stock guard; retry แบบ bounded
- [ ] รองรับ configurable low-stock threshold ต่อ SKU (default 5 ตามระบบเดิม); ปรับ Dashboard และ reorder list ให้ใช้ threshold เดียวกัน
- [ ] UI แสดงหน่วย/variant/จำนวนคงเหลือชัดเจน; barcode และราคาแยกตาม SKU; snapshot หน่วยใน SaleItem ใหม่ โดยใบเสร็จเก่ายังอ่านได้
- [ ] ไม่เพิ่ม fractional stock, recipe/BOM, production planning หรือ lot expiry จนกว่าจะมี requirement แยก

### Acceptance / Exit Gate

- [ ] ตัวอย่าง: เริ่ม 3 ก้อน 0 ชิ้น; แบ่ง 1 ก้อน → เหลือ 2 ก้อน 8 ชิ้น; ขาย 3 ชิ้น → เหลือ 5 ชิ้น; void → กลับเป็น 8 ชิ้น ไม่เพิ่มก้อน
- [ ] การแบ่งพร้อมกันหรือ retry ไม่สร้างสต็อกซ้ำ; หากต้นทางไม่พอ rollback ทุก movement
- [ ] การขายก้อนและการแบ่งก้อนพร้อมกันไม่ oversell; stockQty ตรงกับผลรวม ledger ทุก SKU
- [ ] เปลี่ยน conversion rule หรือชื่อหน่วยแล้วไม่เปลี่ยนประวัติเดิม; SKU เก่า migrate ได้โดยไม่สร้าง opening stock ซ้ำ

**Dependencies:** Phase 0/1 (ไม่ต้องรอ Phase 6 Supplier Receiving เพราะใช้ `InventoryMovement` ledger เดิมได้ทันที); `modules/products/`, `modules/inventory/`, `modules/sales/`, `prisma/`, Dashboard, ReceiptModal และ tests

---

## Phase 8 — Promotions & Bundles (**P2**)

### ที่มาและขอบเขต

นำ promotion ซื้อ 4 แถม 1 จาก Tiny มาออกแบบใหม่บน server-authoritative checkout ของ DDPos; ส่วนลดตามจำนวน/เปอร์เซ็นต์และ bundle เป็นข้อเสนอขยายเพิ่มเติม

- [ ] ยืนยันกติกาซื้อ 4 แถม 1: SKU ที่ร่วมรายการ, สินค้าฟรีเป็น SKU เดียวกันหรือกลุ่ม, ลูกค้าต้องเลือกของแถมหรือเพิ่มอัตโนมัติ, วันเริ่ม/สิ้นสุด, จำนวนสิทธิ์สูงสุด
- [ ] ค่าเริ่มต้นที่เสนอ: ซื้อ SKU เดียวกัน 4 หน่วย รับเพิ่ม 1 หน่วยฟรี; 5 หน่วยใน cart คิดเงิน 4 หน่วย; 10 หน่วยคิดเงิน 8 หน่วย; ไม่ stacking; ต้องยืนยันก่อน implement
- [ ] เพิ่ม Promotion, PromotionRule และ SaleDiscount/adjustment snapshots; เก็บ rule version, eligibility, discount amount, gross/net totals; ไม่แก้ราคา Product เพื่อทำ promotion
- [ ] คำนวณฝั่ง server จากราคาและ rule ที่มีผลจริง; client ส่ง cart และ expected quote เท่านั้น; หากราคา/rule เปลี่ยน ให้ยืนยัน quote ใหม่ก่อน checkout
- [ ] ใช้ integer satang และ integer basis points สำหรับเปอร์เซ็นต์; กำหนด rounding และการจัดสรรส่วนลดต่อ line แบบ deterministic; net >= 0 และ sum(line net) = sale net = payment amount
- [ ] ตัด stock ทั้งสินค้าที่จ่ายเงินและของแถมใน transaction เดียว; ห้ามให้ของแถมเมื่อ stock ไม่พอ; idempotency fingerprint ครอบคลุม cart/quote/payment และคืน snapshot เดิมเมื่อ retry
- [ ] เพิ่ม Manager UI สร้าง/ปิด promotion, preview และ audit; Cashier ไม่มีสิทธิ์แก้ rule หรือส่งส่วนลดเอง
- [ ] Bundle แบบ virtual SKU เป็นงานย่อยหลัง promotion: กำหนด component SKU/qty, version และราคา; ตัด stock ของ components เท่านั้น ไม่ตัด virtual SKU ซ้ำ; snapshot components เพื่อ void/return
- [ ] ปรับ receipt, reports, payment, shift reconciliation และ void ให้แยก gross, discount, net และคืน stock ตาม snapshot จริง; partial refund รอ Phase 9

### Acceptance / Exit Gate

- [ ] ราคา 100 บาทต่อชิ้น: 4 ชิ้น = 400 บาท, 5 ชิ้น = 400 บาท, 10 ชิ้น = 800 บาท ตาม default ที่เสนอ; ตัด stock 4/5/10 ชิ้นตามจริง
- [ ] ทดสอบ rule หมดอายุ, overlapping rules, insufficient gift stock, concurrent checkout, duplicate request, tampered discount, rounding และ rollback
- [ ] Void คืน stock ของแถมและ bundle components ครบเพียงครั้งเดียว; refund อ้างอิง net ที่ชำระจริง
- [ ] ใบเสร็จเก่าและ cash-only checkout ที่ไม่มี promotion ยังทำงาน; report reconcile ได้ทั้งก่อนและหลัง migration

**Dependencies:** Phase 4/5 (ไม่ต้องรอ Phase 6/7 เพราะโปรโมชันซื้อ 4 แถม 1 ทำงานบน `Product`/`Sale` เดิมได้ทันที; Bundle แบบ virtual SKU แยกเป็นงานย่อยภายในเฟส); `modules/promotions/` (ใหม่), `modules/sales/`, `modules/inventory/`, `modules/reports/`, `prisma/`, POS/Receipt UI และ tests

---

## Phase 9 — Advanced Sales Backlog (**P3 / Optional**)

**ไม่ให้ Coding Agent เริ่มงานนี้อัตโนมัติจนกว่าจะมี requirement / business rules ที่อนุมัติ**

| Feature | ต้องยืนยันก่อน implement | ความเสี่ยงหลัก |
|---|---|---|
| Advanced coupons / stacking | ขยายจาก Phase 8 เมื่อมี requirement เพิ่ม | ยอดและ audit ผิด |
| Partial return/refund | อ้างอิง sale item, condition/restock, refund method, partial amount | inventory/ยอดเงินซ้ำ |
| Customer records | เก็บข้อมูลอะไร, retention, PDPA, consent | ข้อมูลส่วนบุคคล |
| QR auto reconciliation | bank/provider/webhook/settlement contract | fake payment / replay |
| Offline mode + sync | conflict resolution, device identity, idempotency, clock skew | double sale / oversell |
| Multi-branch | ownership/warehouse transfer/auth scope/tax entities | architecture change |
| Multi-tenant SaaS | tenant isolation/billing/secrets/availability | security boundary สูง |

---

## 3. Cross-cutting Requirements

### Data & Migration

- ใช้ additive migrations เป็นหลัก (`expand → backfill → switch → contract`) โดย rollout ต้องปลอดภัยสำหรับ app/db versions ที่อาจเหลื่อมกัน
- ห้ามเปลี่ยน `Sale`, `SaleItem`, `Payment`, `InventoryMovement` ประวัติโดยไม่มี migration plan และ reconciliation tests
- เพิ่ม CHECK, UNIQUE, FK, partial indexes ตาม invariant ใหม่พร้อม tests บน PostgreSQL จริง
- เก็บ sale/receipt snapshots ที่ต้องใช้พิมพ์ย้อนหลังก่อนเปลี่ยนชื่อร้าน สินค้า หรือรูปแบบใบเสร็จ
- การปรับ amount/rates คำนวณด้วย integer satang และ rounding rules ที่ระบุไว้ในเอกสาร; สต็อกไม่ติดลบ

### Security

- ทุก Server Action/Route Handler ที่เปลี่ยนข้อมูล: authenticate → authorize → validate → service → transaction → audit
- Least privilege role/database, CSRF/Origin review, session protection, input bounds และ rate limit สำหรับ endpoints ที่เสี่ยง
- การอัปโหลด (เมื่ออนุมัติ) ตรวจ MIME/magic bytes, file size, storage permissions และ prohibit active content
- จำกัดความสามารถ export/รายงาน/บัญชีผู้ใช้ให้ Manager ตามข้อกำหนด; Cashier เห็นข้อมูลตาม scope ที่มีสิทธิ์
- ห้าม log credentials, tokens, bank secrets หรือข้อมูลลูกค้าที่ไม่จำเป็น

### Engineering Quality

- Reuse existing `lib/server/`, `modules/*`, `components/*`, Zod schemas, AppError/ActionResult และ authorization patterns
- แยก UI / services / DB access เหมือน repo เดิม; module ใหม่ต้องมี tests และ documentation
- ไม่เพิ่ม queue/cache/Redis เป็น default; วัด performance ก่อน optimization
- UI ทุกครั้งที่เปลี่ยน sale/payment/shift ต้องมี pending/error/retry states และป้องกัน double submission
- วาง CI checks เป็น mandatory gate; build ไม่ควรผูกกับ live production database

## 4. Release & Verification Gates (ทุก Phase)

1. ตรวจ status/diff ก่อนเริ่ม, อ่าน project/nested `AGENTS.md`, ค้น `.agents/skills` และดูเอกสาร Next.js installed version
2. ระบุ migration + API contract + backward compatibility + security implications ก่อนแก้
3. ทำ targeted unit tests, PostgreSQL integration tests, Playwright E2E ที่กระทบ, lint, typecheck, build
4. ทดสอบ failure modes (timeout/retry, duplicated requests, authorization denial, rollback, concurrent writes) โดยใช้ DB แยก
5. Review diff/status; แก้เอกสารประกอบและ operational runbook; รายงาน VERIFIED / NOT RUN / BLOCKED / UNAVAILABLE
6. ห้าม commit/push/merge/deploy หรือกระทบฐานข้อมูลจริงโดยไม่รับอนุญาต

### Reference commands (ปรับตาม environment จริง)

```powershell
npm ci
npm run db:generate
npm run lint
npx tsc --noEmit
npm run test
npm run test:integration
npm run test:e2e
npm run build
npm audit
```

**หมายเหตุ:** `test:integration` และ `test:e2e` ต้องใช้ `ddpos_test` หรือฐานข้อมูลทดสอบแยกที่จัดเตรียม/migrate แล้ว ตรวจ environment ก่อน run; E2E ใน repo มี `TRUNCATE ... CASCADE` จึง **ห้าม** ชี้ test URL ไปยัง DB ที่มีข้อมูลจริง

## 5. Implementation Order / Dependencies

```mermaid
flowchart LR
  G0[Phase 0: stability & CI gate] --> P1[Phase 1: cashier UX]
  G0 --> P2[Phase 2: receipt layouts & copy]
  G0 -.->|deferred: CASH-only| P3[Phase 3: payment methods]
  G0 --> P4[Phase 4: shifts & cash drawer]
  P4 --> P5[Phase 5: reports & CSV]
  G0 --> P6[Phase 6: supplier & receiving]
  P1 --> P7[Phase 7: units & conversion]
  P5 --> P8[Phase 8: promotions & bundles]
  P8 --> P9[Phase 9: optional advanced sales]
```

**แผนแนะนำรอบแรก:** Phase 0 → Phase 1 → Phase 4 (Shift บน CASH-only) → Phase 5 (Reports) และเลือกทำ Phase 2 (Reprint "สำเนา" + CSS เตรียมไว้), Phase 6, Phase 7 หรือ Phase 8 ตามลำดับความจำเป็นหน้าร้าน ส่วน Phase 3 (โอน/PromptPay) พักไว้จนกว่าจะต้องการเปิดใช้งานจริง

## 6. คำสั่งสำหรับ Coding Agent

```text
อ่าน DDPOS_EXTENSION_ROADMAP.md, AGENTS.md, README.md และ docs/ ที่เกี่ยวข้องก่อน
ตรวจ local git status/diff, project skills (.agents/skills), Next.js installed docs และ source code ล่าสุด
ถือ Roadmap นี้เป็น PLAN ไม่ใช่ข้ออ้างให้แก้ทุก Phase พร้อมกัน

เริ่มเฉพาะ Phase 0 โดยทำ baseline audit/verification ก่อน; ห้ามแก้ production data
หาก Phase 0 ผ่าน ให้เสนอ implementation plan สำหรับ Phase 1 พร้อม affected files,
contracts, migration, tests, risk และ acceptance criteria แล้วจึงเริ่ม Phase 1 ตามขอบเขตที่ได้รับอนุมัติ

คง Next.js/Prisma/PostgreSQL และ UI conventions; ใช้ server-side RBAC,
integer satang, idempotency, audit trail และ transactional integrity เหมือน Core MVP
นำเฉพาะ business requirements จาก Tiny ตาม Phase 7/8 มาพัฒนาใหม่ ห้ามคัดลอก source code หรือ localStorage architecture
ห้าม commit/push/deploy โดยไม่ได้รับคำสั่ง
รายงานผลแยก VERIFIED / NOT RUN / BLOCKED / UNAVAILABLE
```

## 7. Pending Decisions (ก่อน Phase ที่เกี่ยวข้อง)

| คำถาม | ใช้ใน Phase | สถานะ / Default |
|---|---|---|
| เครื่องพิมพ์และความกว้างกระดาษ? | 2 | **ยืนยันแล้ว:** ยังไม่มีเครื่องพิมพ์ความร้อน — ใช้ **A4 เป็นค่าเริ่มต้น** (เตรียม CSS 58/80mm เป็นตัวเลือกเสริม, hardware test = BLOCKED) |
| รับเงินสดอย่างเดียว หรือมีโอน/PromptPay? | 3 | **ยืนยันแล้ว:** คง **CASH เท่านั้น** ยังไม่เพิ่มโอนเงิน/PromptPay (Phase 3 พักไว้ในสถานะ deferred) |
| การรับชำระโอนยืนยันด้วยใคร/อย่างไร? | 3 | พักไว้จนกว่าจะเปิด Phase 3 |
| เปิดกะต่อ cashier หรือ ต่อ terminal? | 4 | ออกแบบ constraint หลังยืนยัน workflow |
| ต้องการรายงาน/CSV คอลัมน์ใด? | 5 | เริ่มจาก aggregate และ CSV ข้อมูลไม่อ่อนไหว |
| ต้องการ supplier/ต้นทุนจริงหรือไม่? | 6 | Receiving แบบจำนวนก่อน; เพิ่ม cost เมื่อมี rule |
| หน่วยนับ/อัตราแบ่งชิ้น/ของเสีย? | 7 | จำนวนเต็มต่อ SKU; ไม่แปลงอัตโนมัติ |
| กติกาซื้อ 4 แถม 1 และ bundle? | 8 | SKU เดียวกัน ไม่ stacking; รออนุมัติก่อนเปิดใช้ |
| ระบบจะใช้ offline จริงหรือไม่? | 9 | ไม่รองรับ offline; DB ต้องพร้อมก่อนรับขาย |

## 8. Audit & Evidence

- **Implementation Status (updated 2026-12-20, verified on `main` + stabilization pass):**
  - **Phase 0 (`DDPOS-008`) — DONE (`19413a2`)**: Isolated PostgreSQL GitHub Actions CI, `prisma@7.10.1` pin, recursive log redaction fix, `Daily Dolly Pos v0.1.0` / `daily-dolly-pos` branding alignment, `docs/OPERATIONS_RUNBOOK.md`.
  - **Phase 1 (`DDPOS-009`) — DONE (`2b34076`)**: Category filter chips, server-authoritative `Enter` SKU lookup, cart ergonomics, `PRICE_CHANGED`/`OUT_OF_STOCK` live recovery. Separate `Product.barcode` is **optional backlog** (not a release blocker; store has no barcode scanner).
  - **Phase 2 (`DDPOS-010`) — DONE (`0339f2b`)**: Reprint `สำเนา (REPRINT)` indicator, A4 default + optional `58mm`/`80mm` terminal print CSS. **Physical thermal printer test = `BLOCKED`** (no hardware).
  - **Phase 3 (`DDPOS-011`) — DEFERRED (`idea`)**: Store remains **CASH-only** per owner decision.
  - **Phase 4 (`DDPOS-012`) — DONE (`41e91a1` + P0/P1 stabilization)**: `Shift` & `CashMovement` with `FOR UPDATE` shift row locking across checkout/close/cash-movement/void, idempotent `openRequestId`/`closeRequestId`/`CashMovement.requestId`, canonical payload replay checks, and explicit `OUT_OF_SHIFT_MANAGER` refund audit channel (never guessing original cashier's drawer).
  - **Phase 5 (`DDPOS-013`) — DONE (`853adb3` + P0 stabilization)**: `RepeatableRead` sales-date reports in `Asia/Bangkok` (`("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok'`), net line revenue (`COALESCE(netLineTotalMinor, lineTotalMinor)`), gross/discount/net summary, and formula-safe Thai UTF-8 BOM CSV export.
  - **Phase 6 (`DDPOS-014`) — DONE (`cfab686`)**: Supplier directory, `StockReceipt` draft/post/cancel workflow, atomic `InventoryMovement` reconciliation, low-stock reorder list, virtual bundle SKU guard.
  - **Phase 7 (`DDPOS-015`) — DONE (`1efd0bf`)**: `unitName`, `variantGroup`, per-SKU `lowStockThreshold`, `ConversionRule`/`StockConversion`, atomic conversions with virtual bundle SKU guard.
  - **Phase 8 (`DDPOS-016`) — DONE (`91358ab` + P1 stabilization)**: Non-stacking Buy-4-Get-1 & basis-point Percent promotions, `SaleDiscount` snapshots, virtual-SKU bundles with derived POS availability (`min(floor(componentStock / qty))`), inactive-component guards, two-way nested bundle lock/prevention, and direct stock/receipt/conversion blocks on virtual SKUs.

- Revision 1.1: เพิ่ม Phase 7/8 จากแนวคิด Tiny ที่สรุปไว้ในการสนทนาก่อนหน้า; ไม่ได้ตรวจ Tiny source ใหม่ในรอบนี้. Unit conversion, variants, bundles และ configurable thresholds เป็นข้อเสนอเพิ่มเติมของแผน ไม่ใช่ feature parity ที่ยืนยันแล้ว.

- **VERIFIED (static):** GitHub repository tree, `README.md`, `package.json`, `AGENTS.md`, `prisma/schema.prisma`, ตัวอย่าง services/components และ tests; ไม่ได้แก้ Repository
- **NOT RUN:** Local install, lint, TypeScript, build, integration/E2E, migration, restore, printer tests, load tests
- **UNAVAILABLE:** `C:\Users\GameMaster\.codex\AGENTS.md`, `E:\AgentSkills` และ local workspace; ผู้พัฒนาต้องเปิดจากเครื่องปลายทาง
- **Source of truth:** https://github.com/GameMasterTH/DDPos ; แผนนี้ต้อง reconcile กับ local uncommitted code ก่อนเริ่มงานจริง

