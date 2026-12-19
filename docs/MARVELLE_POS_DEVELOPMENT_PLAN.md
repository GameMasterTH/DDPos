# Marvelle POS — Core Development Plan

- วันที่: 19 ธันวาคม 2026
- Revision: 1.2 — PostgreSQL / Self-host (THB, Custom Session Auth, Local Baseline Verified)
- Work mode: PLAN
- Repository: https://github.com/systemzerodev/marvelle-pos-system (Local workspace: `DDPos`, local commit `0ce6234` + untracked v0.4.0 codebase — ต้อง commit baseline ก่อนเริ่ม Phase 0)
- Baseline ที่ตรวจ: Local workspace `DDPos` (Node `v24.19.0`, npm `11.17.0`, Next.js `16.2.9`, `tsc` & `lint` ผ่าน)
- Product baseline: v0.4.0 ตาม README; package version 0.1.0
- เป้าหมาย: Core MVP สำหรับร้านเดียว ก่อนเพิ่มฟีเจอร์ใหม่

## 1. Objective & Scope

ทำให้ระบบเดิมสามารถจัดการสินค้า รับสินค้าเข้าสต็อก ขายสินค้า บันทึกการชำระเงิน ออกใบเสร็จ ตรวจประวัติการขาย และดูยอดขายจริงได้ โดยข้อมูลไม่หายเมื่อ refresh หรือ restart และผู้ใช้งานเข้าถึงเฉพาะสิทธิ์ของตน

### In scope

- Database, migrations, shared data layer, product CRUD, inventory movements
- Authentication, server-side authorization, cashier/manager accounts
- Checkout ที่ atomic, ป้องกันขายเกินสต็อกและการส่งคำขอซ้ำ
- บันทึกการรับเงินสดและเงินทอน, ใบเสร็จ, ประวัติธุรกรรม, การยกเลิกการขายแบบมี audit
- Dashboard จากข้อมูลจริง, การตั้งค่าร้าน, backup/restore, tests และคู่มือติดตั้ง

### Out of scope

- ไม่ย้ายหรือเพิ่มฟีเจอร์จาก Tiny Bakery POS (เช่น cake slices และ buy 4 get 1)
- ไม่เพิ่ม SaaS, multi-tenant, multi-branch, customer loyalty, promotion engine, offline sync, payment gateway/QRIS integration, PDF/Excel export หรือ advanced analytics
- ไม่ redesign UI ทั้งหมด; ใช้ layout และ navigation เดิม
- ไม่ทำระบบบัญชีเต็มรูปแบบหรือใบกำกับภาษีตามกฎหมายจนกว่าจะทราบเขตอำนาจและข้อกำหนดจริง

## 2. Baseline & Findings

| Source | สภาพปัจจุบัน | งานที่ต้องทำ |
|---|---|---|
| `app/pos/page.tsx` | cart ใน React state, สินค้า hardcoded, checkout สร้าง receipt แล้วล้าง cart | เชื่อมข้อมูลจริง, server checkout, stock validation, receipt snapshot |
| `app/products/page.tsx` | สินค้า hardcoded, ปุ่ม Add/Edit/Delete และ search ยังไม่ทำงาน | CRUD, search, pagination, stock display |
| `data/products.ts` | mock products ซ้ำกับหน้าต่าง ๆ และ stock ไม่ตรงกัน | ใช้เป็น optional demo seed เท่านั้น |
| `app/dashboard/page.tsx` | ตัวเลขคงที่ 0 | aggregate จากธุรกรรมจริง |
| `app/transactions/page.tsx` | placeholder | history, detail, receipt reprint, void |
| `app/settings/page.tsx` | placeholder | store settings และ user management |
| `app/layout.tsx`, `components/layout/Sidebar.tsx` | shared shell | session-aware navigation, logout, route protection |
| `app/globals.css` | print CSS สำหรับ A4 | ตรวจการพิมพ์และการแบ่งหน้า |
| `package.json` | Next 16.2.9, React 19.2.4, TS 5, Tailwind 4 | คง stack เดิม ตรวจ compatibility ก่อนเพิ่ม dependency |

Bug ที่ต้องแก้: receipt ใช้ `totalItems` และ `subtotal` จาก cart ที่ถูกล้างแล้ว และมี subtotal ซ้ำใน JSX (`app/pos/page.tsx:336-358`); Print CSS (`app/globals.css`) ไม่ได้ override `max-h-[90vh] overflow-y-auto` ของ `#receipt` ทำให้ใบเสร็จรายการยาวถูกตัดตอนพิมพ์; invoice ใช้ UUID เพียง 8 ตัวอักษรโดยไม่มี unique constraint; cashier/payment ถูก hardcode เป็น Admin/Cash; หน้า POS ไม่ตรวจสต็อก

## 3. Architecture Decision

ใช้ Next.js App Router แบบ modular monolith, Server Components สำหรับการอ่านข้อมูลเมื่อเหมาะสม และ Server Actions สำหรับ mutations ที่ UI เรียกใช้ โดยทุก mutation ต้องตรวจ session, authorization และ validate input ที่ server; ไม่จำเป็นต้องสร้าง REST API แยกใน MVP

- PostgreSQL + Prisma เป็นฐานข้อมูลหลักตั้งแต่ Phase 1 ตามข้อสรุปของผู้ใช้ รองรับ concurrent checkout และ self-host บนเครื่อง Local Host ที่มีอยู่
- **ยืนยันแล้ว**: ใช้ Local PostgreSQL instance เดิมที่มีอยู่ (ที่ใช้โฮสต์ ProjectManagement) โดยสร้าง **database และ role แยกต่างหาก** สำหรับ DDPos/Marvelle POS เท่านั้น (ห้ามแตะฐานข้อมูล ProjectManagement เดิม); ไม่เปิด port 5432 สู่ Internet
- แยก migration role จาก runtime role ตามความเหมาะสม; runtime ไม่ใช้ superuser; กำหนด connection pool, timeout และ TLS เมื่อเชื่อมผ่านเครือข่ายที่ไม่เชื่อถือ
- **ยืนยันแล้ว (Auth MVP)**: ใช้ Zod สำหรับ runtime validation และ **Custom Session Auth** (Prisma `User` + `Session` table, Node.js built-in `crypto.scrypt` สำหรับ password hashing, และ HttpOnly/Secure opaque token cookie) เพื่อลดความเสี่ยง compatibility กับ Next.js 16.2.9 + Node 24 และสามารถ migrate ไป Better Auth ในอนาคตได้; หมายเหตุ Next.js 16 ใช้ `proxy.ts` แทน `middleware.ts` และยังคงบังคับ auth check ใน Data Access Layer / Layout / Server Actions
- **ยืนยันแล้ว (Currency & Timezone)**: ใช้ **THB** (`th-TH`, แสดง `฿`) และ Timezone **`Asia/Bangkok`** เก็บเงินเป็น integer minor units (**satang = บาท × 100**); ห้ามใช้ floating-point ในการคิดเงิน; ตรวจ safe integer และขอบเขต DB; ห้ามเปลี่ยน currency ของยอดขายเก่าย้อนหลัง

```mermaid
flowchart TD
  UI[Existing Next.js UI] --> Q[Server queries / Server Actions]
  Q --> A[Session / RBAC / Validation]
  A --> S[Domain services: Products, Inventory, Sales, Settings]
  S --> D[Prisma data layer]
  D --> DB[(PostgreSQL persistent storage)]
  S --> L[Audit records]
  L --> DB
```

### Proposed file layout (ปรับตาม conventions จริง)

```text
app/
  (auth)/login/page.tsx
  (protected)/layout.tsx
  (protected)/dashboard/page.tsx
  (protected)/products/page.tsx
  (protected)/pos/page.tsx
  (protected)/transactions/page.tsx
  (protected)/settings/page.tsx
components/pos/                 # cart, product picker, receipt
lib/server/                    # db, auth, authorization
modules/products/              # schema, queries, actions, service
modules/inventory/
modules/sales/
modules/settings/
prisma/schema.prisma
prisma/migrations/
prisma/seed.ts
Dockerfile                     # if container deployment selected
compose.yaml                   # if container deployment selected
.env.example
tests/unit/
tests/integration/
tests/e2e/
```

Route groups เป็นข้อเสนอเพื่อแยก login ออกจาก sidebar; URL เดิมต้องคงอยู่ และไม่สร้าง route ซ้ำระหว่าง migration. ใช้ server-only boundaries สำหรับ database/auth modules. ไม่ต้องเพิ่ม abstraction หาก module ยังเล็ก

### Self-host deployment

- Browser → HTTPS reverse proxy → Next.js → PostgreSQL ผ่าน private network; browser ไม่เชื่อม DB โดยตรง
- หากใช้ Compose ให้แยก app และ db services พร้อม named volume; หากใช้ DB เดิมให้กำหนด connection ผ่าน environment โดยไม่สร้าง DB ซ้ำ
- ตรวจ health/readiness, restart persistence, migration ก่อน release และ backup นอกเครื่อง Host; ห้าม deploy จริงโดยไม่ได้รับอนุญาต
- Better Auth เป็นแผนย้ายระบบในอนาคตหลัง MVP (MVP ใช้ Custom Session Auth บน Prisma + Node `scrypt`)

## 4. Data Model & Invariants

| Entity | Fields สำคัญ / constraints |
|---|---|
| User | id, username unique, passwordHash, role (MANAGER/CASHIER), active, timestamps |
| Session | id/token hash, userId, expiresAt; หรือ schema ของ auth library ที่เลือก |
| Product | id, sku unique, name, category, priceMinor >= 0, stockQty >= 0, active, timestamps |
| InventoryMovement | id, productId, delta (nonzero), reason, saleId nullable, actorId, createdAt |
| Sale | id, invoiceNo unique, requestId unique, requestFingerprint, cashierId, cashierNameSnapshot, storeSnapshot (storeName/address/contact/receiptFooter), status COMPLETED/VOIDED, currency (THB), totalMinor, createdAt, voidedAt nullable, voidedById nullable, voidReason nullable, refundConfirmedAt nullable |
| SaleItem | saleId, productId, sku/name/price snapshots, qty > 0, lineTotalMinor |
| Payment | saleId unique สำหรับ single cash payment, method CASH, receivedMinor, changeMinor, amountMinor, createdAt |
| StoreSettings | singleton id, storeName, address, contact, currency, timezone, receiptFooter |
| AuditLog | actorId, action, entityType, entityId, safe metadata, createdAt |

- ใช้ foreign keys, unique constraints และ CHECK constraints ผ่าน migration SQL เมื่อ Prisma schema ไม่สามารถแสดง constraint ได้; ทดสอบ FK และ CHECK constraints บน PostgreSQL จริง
- Index ตาม query: Sale(createdAt, status), InventoryMovement(productId, createdAt), AuditLog(createdAt), Sale(cashierId, createdAt)
- Product ที่มีประวัติขายใช้ deactivate แทน hard delete; sale items เก็บ snapshot เพื่อให้ราคาและชื่อในใบเสร็จเก่าไม่เปลี่ยน
- ทุก stock change ต้องมี movement ใน transaction เดียวกัน; opening stock ต้องสร้าง movement ด้วย; stockQty ต้องสอดคล้องกับผลรวม movements
- Audit ไม่เก็บ password, token, session cookie หรือข้อมูลลับ; ห้ามให้ UI แก้ไขหรือลบ audit records
- การ void ต้องทำได้ครั้งเดียวโดย manager พร้อมเหตุผล; คืน stock ตามรายการเดิมและบันทึก reversal; แสดงสถานะเงินคืนที่บันทึกจริง ไม่อ้างว่าโอนเงินคืนอัตโนมัติ

## 5. Interfaces & Checkout Contract

Server Actions / services (ชื่อเสนอ):

| Interface | Input / behavior | Permission |
|---|---|---|
| listProducts | search, page, active filter | Cashier/Manager |
| createProduct / updateProduct / deactivateProduct | validated product fields; stock ไม่แก้ผ่าน updateProduct | Manager |
| adjustStock | productId, delta, reason | Manager |
| checkout | requestId, items[{productId, qty, expectedPriceMinor}], cashReceivedMinor | Cashier/Manager |
| listSales / getSale | date range, page, invoice; cashier จำกัดรายการของตน | Cashier/Manager |
| voidSale | saleId, reason, confirmation of cash refund if applicable | Manager |
| updateStoreSettings / manageUsers | validated fields; protect last active manager | Manager |

Checkout algorithm:

1. ตรวจ session และ role; validate requestId, จำนวนรายการ, positive integer qty, cash amount และ limits; รวม productId ซ้ำก่อนตรวจ stock
2. เปิด DB transaction; ตรวจ idempotency key ที่ผูกกับ cashier และ canonical payload fingerprint; request ซ้ำ payload เดิมคืน sale เดิม, payload ต่างกันให้ conflict
3. โหลด active products และราคาจาก DB; ถ้าราคาเปลี่ยนจาก expectedPrice ให้ส่ง PRICE_CHANGED เพื่อให้ cashier ยืนยันใหม่; ไม่ใช้ราคาจาก client เป็น authoritative
4. คำนวณ line totals และ grand total ด้วย integer arithmetic; reject เงินรับไม่พอ
5. ลด stock แบบ conditional update (`stockQty >= qty`) และตรวจ affected row count; ถ้าไม่ครบ rollback ทั้งหมด; จัดลำดับการ update ตาม productId เพื่อลด deadlock; retry แบบ bounded สำหรับ serialization failure/deadlock ที่ retry ได้ โดยใช้ requestId เดิม; เมื่อ unique conflict ของ requestId ให้ rollback แล้วอ่าน sale ที่ commit แล้วและตรวจ fingerprint/owner ก่อนคืนผล
6. สร้าง sale, items, payment, movements และ audit ภายใน transaction เดียว; invoice ใช้ full UUID หรือเลขที่มี DB uniqueness; ห้ามพึ่ง UUID ที่ตัดสั้นเพียงอย่างเดียว
7. Commit แล้วคืน immutable receipt DTO; UI ล้าง cart หลัง success เท่านั้น; เมื่อ network error ให้ retry ด้วย requestId เดิมหรือค้น sale ที่สำเร็จแล้ว
8. Receipt และ reprint ใช้ sale snapshot ไม่อ่าน cart ปัจจุบัน; ไม่รับรองว่าพิมพ์สำเร็จจาก `window.print()` เพียงอย่างเดียว

Error codes: UNAUTHENTICATED, FORBIDDEN, VALIDATION_ERROR, NOT_FOUND, OUT_OF_STOCK, PRICE_CHANGED, INSUFFICIENT_CASH, CONFLICT, TEMPORARY_UNAVAILABLE, INTERNAL_ERROR. ไม่ส่ง stack trace หรือ DB error ดิบให้ client

## 6. Implementation Roadmap

### Phase 0 — Baseline & Decisions (P0)

- [ ] ตรวจ local Git root, status/diff และ commit local baseline (`0ce6234` + untracked v0.4.0 codebase) ก่อนเริ่มแก้ไข เพื่อให้แยก diff ได้ชัดเจน
- [ ] อ่าน Next.js 16 docs ที่ `node_modules/next/dist/docs/` ตาม AGENTS.md (โดยเฉพาะ `16-proxy.md`, Server Actions และ `authentication.md`)
- [ ] ปักธง Prisma version (v6 vs v7 + `@prisma/adapter-pg`) ให้เข้ากันกับ Node `v24.19.0` + Next.js `16.2.9`
- [ ] รัน baseline lint (`npm run lint`), typecheck (`npx tsc --noEmit`), build (`npm run build`); บันทึกผล baseline
- [ ] ยืนยันรายละเอียดที่เหลือ: receipt printer/paper size (A4 หรือ thermal 58/80mm) และ connection/credentials ของ Local PostgreSQL สำหรับสร้าง DB/role แยก (THB/`Asia/Bangkok`, Local PostgreSQL และ Custom Session Auth ยืนยันแล้ว)
- [ ] แก้ receipt state bug, subtotal ซ้ำใน `app/pos/page.tsx` และแก้ Print CSS overflow (`max-height: none !important; overflow: visible !important;` บน `#receipt` ใน `@media print` ของ `app/globals.css`) พร้อม regression test โดยไม่ redesign

Exit gate: baseline committed & documented, Prisma version confirmed, receipt totals ไม่เปลี่ยนเมื่อ cart ถูกล้าง และ print CSS ไม่ตัดใบเสร็จยาว

### Phase 1 — Database Foundation (P0)

- [ ] เพิ่ม Prisma โดยใช้ PostgreSQL provider และ migration สำหรับ schema ในหัวข้อ 4; เลือก adapter/config ตาม Prisma version ที่ใช้จริง
- [ ] เพิ่ม server-only DB client และ environment validation; `.env.example` ไม่มี secret; ไม่ commit credentials; แยก DATABASE_URL สำหรับ development/test/production
- [ ] แยก demo seed จาก production bootstrap; production เริ่มด้วยข้อมูลร้านจริงและ manager ที่ตั้งรหัสผ่านอย่างปลอดภัย
- [ ] ทดสอบ migration บน DB ว่าง, constraints, FK, unique keys และ persistence หลัง restart
- [ ] เตรียม PostgreSQL backup/restore procedure ตั้งแต่เริ่มใช้ DB; ใช้ `prisma migrate dev` เฉพาะ development และ `prisma migrate deploy` สำหรับ release; ห้าม reset production DB

Exit gate: schema reproducible, migration และ integration tests ผ่าน, ไม่มี mock data ปะปน production

### Phase 2 — Authentication & Authorization (P0)

- [ ] เพิ่ม login/logout, secure session, password hashing, rate limit login และ session expiry/revocation
- [ ] ป้องกันทุก protected page, server action และ data query; ตรวจ CSRF/origin ตาม framework/auth library
- [ ] Manager จัดการสินค้า, stock, settings, users, void และดูยอดรวม; Cashier ขายสินค้าและดู/พิมพ์รายการของตน
- [ ] เพิ่ม user management: create, deactivate, reset password; ป้องกันการปิด manager คนสุดท้าย
- [ ] Sidebar แสดงเมนูตาม role แต่ไม่ใช้ UI hiding เป็น security boundary

Exit gate: anonymous/unauthorized direct requests ถูกปฏิเสธ; cashier ไม่สามารถเปลี่ยนราคา/stock/role/void ได้

### Phase 3 — Products & Inventory (P0)

- [ ] แทน hardcoded arrays ด้วย shared DB queries ใน Products และ POS
- [ ] ทำ Add/Edit/Deactivate, SKU uniqueness, search, pagination และ validation
- [ ] ทำ restock/adjust stock พร้อม reason, actor, timestamp และ movement history; ห้าม stock ติดลบ
- [ ] แสดง active/inactive และ stock ที่อ่านจาก DB; ปรับ UI loading/empty/error states
- [ ] ไม่ลบสินค้าเก่าที่มีธุรกรรมอ้างอิง

Exit gate: เพิ่ม/แก้สินค้าจาก Products แล้ว POS อ่านข้อมูลเดียวกัน; restart แล้วยังอยู่; stock adjustments มี audit

### Phase 4 — POS Checkout & Receipt (P0)

- [ ] แยก cart UI ออกจาก server checkout; รักษาหน้าตาเดิมและ search/quantity controls
- [ ] ทำ checkout ตาม contract ในหัวข้อ 5 พร้อม transaction, stock guards, idempotency และ price-change handling
- [ ] เพิ่ม cash received/change, confirmation และ pending/error states; disable submit ระหว่าง pending แต่ไม่ใช้แทน server idempotency
- [ ] Receipt ใช้ immutable sale DTO, cashier จริง, payment จริง, invoice unique และ store snapshot ที่จำเป็นต่อ reprint
- [ ] ทดสอบ print CSS A4 เดิม; รองรับขนาดกระดาษจริงเมื่อยืนยัน hardware แล้ว

Exit gate: ขายสำเร็จหนึ่งครั้งต่อ request, stock ลดถูกต้อง, receipt totals ตรงกับ DB, failure ไม่สร้าง partial sale

### Phase 5 — Transactions & Dashboard (P0)

- [ ] Transaction history พร้อม pagination, date/invoice filters, detail และ reprint
- [ ] Manager void พร้อม reason, cash refund confirmation, stock reversal และ audit; ห้าม delete sale
- [ ] Dashboard ใช้ aggregate จาก completed sales ตาม store timezone; แสดงยอดสุทธิและจำนวน orders โดยแยก voided sales ให้ตรวจสอบได้
- [ ] Products count ใช้ DB; ซ่อน QRIS card ที่ยังไม่มี implementation แทนการแสดงตัวเลขหลอก
- [ ] จำกัดการเข้าถึงรายงานตาม role; ใช้ indexes และ bounded queries

Exit gate: ยอดขายบน dashboard reconcile กับ transaction history; void แล้ว stock/ยอดขายถูกต้อง; reprint ไม่เปลี่ยนข้อมูลเก่า

### Phase 6 — Settings, Operations & Release (P0)

- [ ] Store name/address/contact/receipt footer/timezone; validation และ audit
- [ ] Currency lock หลังมีธุรกรรม; tax settings ยังไม่เปิดใช้งานจนกำหนด tax policy และข้อกฎหมาย
- [ ] Production configuration: HTTPS ผ่าน reverse proxy เดิม, persistent PostgreSQL storage, least-privilege OS/DB roles, secure secrets, structured logs และ health check; จัดทำ Dockerfile/compose.yaml หากเหมาะกับ host จริง; ไม่เปิด DB port สู่ Internet
- [ ] PostgreSQL backup ด้วย `pg_dump -Fc` และ restore ด้วย `pg_restore` บน database แยก; สำรอง role/config ที่จำเป็นอย่างปลอดภัย; ไม่ copy live data directory เป็น logical backup
- [ ] ตั้ง backup cadence/retention ตาม RPO/RTO ที่เจ้าของร้านยืนยัน; เก็บสำเนานอกเครื่องและจำกัดสิทธิ์; ทดลอง restore บนเครื่องแยก
- [ ] README: install, env, migrations, bootstrap manager, build/start, backup/restore, troubleshooting
- [ ] รัน regression suite, dependency audit, manual printer test และ UAT ก่อน release

Exit gate: release checklist ผ่าน, restore ทดสอบจริง, ไม่มี critical/high unresolved security issue ที่กระทบการขาย, เจ้าของร้านยอมรับ workflow

## 7. Test Strategy

เพิ่ม Vitest (หรือ test runner ที่เหมาะกับ stack จริง), integration tests บน isolated PostgreSQL test database (ใช้ version เดียวกับ production เมื่อทำได้) แยกจาก production และ Playwright E2E; ไม่ใช้ production data ใน tests

| Test | Expected result |
|---|---|
| Unit: quantity/price/cash validation | reject negative, fractional qty, overflow และ invalid input |
| Unit: totals/change/receipt | integer totals ถูกต้อง; receipt ไม่ขึ้นกับ cart |
| Integration: successful checkout | sale/items/payment/movements ครบและ stock ถูกต้อง |
| Integration: insufficient stock / forced failure | rollback ทุก record; stock ไม่ติดลบ |
| Integration: concurrent checkout last item | ใช้ independent DB connections; สำเร็จได้เพียงหนึ่งรายการ; อีกคำขอ conflict/out of stock หรือ retry ตาม policy |
| Integration: duplicate request / altered payload | sale เดิมสำหรับ payload เดิม; conflict สำหรับ payload ต่างกัน |
| Integration: price change | ต้องยืนยันราคาใหม่ก่อนขาย |
| Integration: void twice | reversal ครั้งเดียว; audit และ stock ถูกต้อง |
| Integration: unauthorized direct mutation | reject ทุก action ที่ role ไม่มีสิทธิ์ |
| E2E: manager adds product, cashier sells | ข้อมูลเชื่อมกันทุกหน้า; dashboard/history ถูกต้อง |
| E2E: refresh/restart/reprint | ข้อมูลคงอยู่; ใบเสร็จเดิมไม่เปลี่ยน |
| Operations: backup restore | เปิด DB ที่ restore ได้และ reconcile ยอดขาย/stock |
| Manual: actual printer | ขนาดกระดาษ, page break, ภาษาและจำนวนเงินถูกต้อง |

Verification commands (ปรับตาม scripts ที่เพิ่มจริง):

```bash
npm ci
npm run lint
npx tsc --noEmit
npm run test
npm run test:integration
npm run build
npm run test:e2e
npm audit
```

เพิ่ม scripts ที่ยังไม่มีใน package.json อย่างตั้งใจ; อย่าอ้างว่าคำสั่งผ่านหากยังไม่ได้รัน. CI ใช้ isolated test DB และไม่ deploy อัตโนมัติโดยไม่ได้รับอนุญาต

## 8. Release Acceptance Criteria

- [ ] Manager login, เพิ่มสินค้าและรับ stock เข้าได้
- [ ] Cashier login, ค้นสินค้า, เพิ่ม/ลด cart, รับเงินสดและคิดเงินทอนได้
- [ ] Checkout บันทึก sale/payment และตัด stock แบบ atomic; retry ไม่ขายซ้ำ
- [ ] ข้อมูลคงอยู่หลัง refresh/restart; receipt และ reprint ถูกต้อง
- [ ] Transactions และ Dashboard แสดงข้อมูลจริงและ reconcile ได้
- [ ] Manager void ได้โดยมี audit และคืน stock ครั้งเดียว
- [ ] Cashier ไม่มีสิทธิ์แก้สินค้า, stock, settings, users หรือ void ผ่าน direct requests
- [ ] Backup/restore ผ่านการทดสอบ และมีคู่มือปฏิบัติงาน
- [ ] Build, lint, typecheck, tests และ security checks ผ่านหรือมีข้อยกเว้นที่ได้รับการอนุมัติอย่างชัดเจน

## 9. Risks & Decisions Requiring Confirmation

| Risk / decision | Mitigation / confirmation |
|---|---|
| Currency/locale (ยืนยันแล้ว) | ใช้ **THB** (`th-TH`, satang ×100, `฿`) และ timezone **`Asia/Bangkok`**; อัปเดตการแสดงผลจาก `Rp` เป็น `฿` |
| PostgreSQL hosting (ยืนยันแล้ว) | ใช้ Local PostgreSQL instance เดิม (โฮสต์ ProjectManagement) โดยสร้าง database และ role แยกสำหรับ DDPos; ทดสอบ concurrent checkout จาก independent connections |
| Auth stack (ยืนยันแล้ว) | MVP ใช้ Custom Session Auth (Prisma + Node `scrypt` + HttpOnly cookie); วางโครงสร้างให้ย้ายไป Better Auth ได้ในอนาคต |
| Receipt printer | ยืนยัน A4 หรือ thermal 58/80mm; ทดสอบ hardware จริง |
| Tax / legal receipt | ยืนยันข้อกำหนดใบกำกับภาษีไทยก่อนเปิด tax/invoice compliance (out of scope ใน MVP) |
| Prisma version & Next.js 16 | ปักธง Prisma v6 vs v7 ให้เข้ากันกับ Node `v24.19.0` + Next.js `16.2.9` ใน Phase 0 |
| Cash-only MVP | เป็นข้อเสนอสำหรับ baseline; ยืนยันว่าร้านต้องการบันทึกช่องทางอื่นหรือไม่ก่อน release |
| Existing local changes | Commit local baseline (`0ce6234` + untracked files) ก่อนเริ่ม Phase 0 เพื่อไม่ให้ diff ปนกัน |

## 10. Instructions for Implementation Agent

ทำทีละ phase ตามลำดับ; ก่อนแก้ไฟล์ให้ตรวจ project instructions, requirements, impacted files และ tests. รักษา UI/URL เดิม, หลีกเลี่ยง unrelated refactor และ dependency ที่ไม่จำเป็น. เพิ่ม tests สำหรับ behavior changes. ตรวจ git status/diff ก่อนและหลัง; ไม่ commit/push/deploy โดยไม่ได้รับคำสั่ง. รายงาน Summary, Changed, Verification (VERIFIED/NOT RUN/UNAVAILABLE/BLOCKED), Risks/Notes และ exit gate ของ phase ก่อนเริ่ม phase ถัดไป. หากพบข้อกำหนดที่กระทบเงิน สิทธิ์ หรือ data model ซึ่งยังไม่ชัด ให้ถามก่อนดำเนินการ

## 11. Planning Verification

- VERIFIED: remote repository tree, README, package.json, AGENTS.md, CLAUDE.md, หน้าหลัก, layout, print CSS, mock data และ license จากการตรวจ GitHub ก่อนหน้านี้
- UNAVAILABLE: local repository ที่ผู้ใช้ติดตั้ง, `C:\Users\GameMaster\.codex\AGENTS.md`, `E:\AgentSkills`, local nested skills และ local Git status/diff
- NOT RUN: installation, build, lint, typecheck, tests, dependency audit, migration และ runtime verification
- ไม่มีการแก้ไข repository; เอกสารนี้เป็นแผนเสนอ ไม่ใช่ผลการ implement. PostgreSQL ได้รับการยืนยันจากผู้ใช้แล้ว; cash-only, role model และ proposed file layout เป็นการตัดสินใจเบื้องต้นที่ต้องยืนยันตามข้อกำหนดจริง
