# DDPos | ตรวจรับ Safari บน iPad จริง · BAK-011 / AC-11b

**รายการเสริม · NOT RUN** เจ้าของยกเว้นการทดสอบ iPad จริงสำหรับรอบนี้ การเชื่อมต่อผ่าน Tailscale จะทำภายหลัง เอกสารนี้เป็นแผนทดสอบ ทุกกรณียังเป็น NOT RUN ห้ามใช้ผล WebKit จำลองแทนผลบน iPad จริง

[ดาวน์โหลดแบบบันทึกผล CSV](DDPOS_IPAD_UAT_RESULTS.csv) · [Spec § AC-11b](DDPOS_BAKERY_SPEC.md) · [แผน Phase 1](DDPOS_BAKERY_IMPLEMENTATION_PLAN.md) · [Runbook](OPERATIONS_RUNBOOK.md#tablet-checkout-rehearsal)

ทำสำเนา CSV ต่อหนึ่ง build และหนึ่งอุปกรณ์ ใช้ N01–N04 ครั้งเดียว จากนั้นทำ U01–U15 เริ่มแนวตั้ง (P) และเริ่มแนวนอน (L) รอบละหนึ่งกะ แล้วปิดด้วย N05 รวม 35 แถว อ่านข้อ 4 ก่อนเริ่มทดสอบเงินสด

- Run ID ______ วันที่และเวลาไทย ______ ผู้ทดสอบ ______ ผู้ตรวจฐาน ______ ผู้อนุมัติ UAT ______
- รุ่น iPad ______ iPadOS / Safari ______ ระดับซูม ______ build ID / hash ของชุดที่ทดสอบ ______
- ชื่อ HTTPS ภายใน ______ IP เครื่อง UAT ______ IP iPad ______ PostgreSQL port ______ role ทดสอบ ______
- Flags ที่เปิด ______ อ้างอิงการสำรองและทดสอบกู้คืน ddpos_test ______ สถานที่เก็บหลักฐาน ______

## 1. ตรวจเป้าหมายก่อนเปิดให้ iPad เข้า

ใช้เฉพาะ instance ทดสอบที่ได้รับอนุมัติและแยกจากงานร้านจริง ขั้นตอนนี้ไม่อนุมัติการ deploy, migration, เปิด firewall, ติดตั้งใบรับรอง หรือเปิดบริการใหม่ ถ้ายังไม่มีสภาพแวดล้อมพร้อม ให้บันทึก BLOCKED พร้อมสิ่งที่ขาด ห้ามใช้ ddpos_dev หรือ production ทดแทน

- [ ] ยืนยัน build รวมการแก้ไขที่ยังไม่ commit ด้วยรหัส artifact หรือ hash ของ build จด branch และ HEAD ประกอบ ใช้ข้อมูลสมมติทั้งหมด ปิด LINE, AI และการส่งออกภายนอก หยุดชุด integration และ E2E ที่ล้างตารางตลอดช่วง UAT
- [ ] ตรวจหลักฐาน backup และการกู้คืนก่อนเริ่มเขียนข้อมูล ตรวจ schema ที่เตรียมไว้ตรงกับ build หากไม่ตรงให้หยุด ห้าม reset, seed ทับ หรือ migrate ระหว่าง UAT
- [ ] ผู้ดูแลตรวจค่าจริงของ process ที่ให้บริการในเครื่องทดสอบผ่านช่องทางจัดการ secret ทั้ง DATABASE_URL, TEST_DATABASE_URL, MIGRATION_DATABASE_URL ต้องชี้ role ทดสอบเดียวกันที่ 127.0.0.1 พอร์ตเฉพาะ ฐาน ddpos_test และ schema public ระวัง dotenv และค่าที่สืบทอดจาก shell เพราะ Prisma CLI เลือก MIGRATION_DATABASE_URL ก่อน ดู [Prisma config](../prisma.config.ts) และ [ตัวตรวจเป้าหมาย](../prisma/migration-target.ts)
- [ ] ตัวอย่าง PowerShell ด้านล่างตรวจค่าที่โหลดไว้แล้วใน session ของงาน UAT ก่อนเชื่อมต่อ ใส่พอร์ตและ role จากใบงานที่ยืนยันแยกกัน ไม่คัดลอก URL ลงเอกสาร ห้ามถือว่า shell อื่นยืนยันค่าของ process ที่รันอยู่ได้

```powershell
$expectedPort = [int](Read-Host 'Approved UAT PostgreSQL port')
$expectedRole = Read-Host 'Approved UAT role'
if ($expectedPort -lt 1 -or $expectedPort -gt 65535 -or !$expectedRole) { throw 'STOP' }
foreach ($name in 'DATABASE_URL','TEST_DATABASE_URL','MIGRATION_DATABASE_URL') {
    $value = [Environment]::GetEnvironmentVariable($name, 'Process')
    $uri = $null
    if (![Uri]::TryCreate($value, [UriKind]::Absolute, [ref]$uri) -or
        $uri.Scheme -notin 'postgresql','postgres' -or $uri.Host -ne '127.0.0.1' -or
        $uri.Port -ne $expectedPort -or $uri.AbsolutePath -cne '/ddpos_test' -or
        $uri.UserInfo.Split(':')[0] -cne $expectedRole -or $uri.Fragment -or
        $uri.Query -cnotin '','?schema=public') { throw "STOP $name" }
    Write-Output "$name OK 127.0.0.1 $expectedPort ddpos_test $expectedRole"
}
```

ผู้ดูแลใช้การเชื่อมต่ออ่านอย่างเดียวที่ยืนยันปลายทางแล้วจากเครื่อง UAT เท่านั้น ตรวจผลต่อไปนี้ก่อนทำรายการ หยุดทันทีถ้าชื่อฐาน ผู้ใช้ IP พอร์ต schema ไม่ตรงหรือ superuser เป็น true

```sql
SELECT current_database(), current_user, inet_server_addr(), inet_server_port(),
       current_schema(), rolsuper
FROM pg_roles WHERE rolname = current_user;
```

## 2. เข้า HTTPS ภายใน LAN

1. ผู้ดูแลยืนยันเส้นทางที่มีอยู่ ตัวอย่างสมมติคือ iPad → Wi-Fi ทดสอบ → https://ddpos-uat.example.test → reverse proxy ที่ IP ภายในเครื่อง UAT พอร์ต 443 → Next.js ที่ 127.0.0.1:3100 → PostgreSQL ที่ 127.0.0.1 พอร์ตเฉพาะของ ddpos_test ใช้ชื่อและพอร์ตจริงจากใบงาน ห้ามพิมพ์ localhost หรือ 127.0.0.1 บน iPad
2. ตรวจว่า DNS ภายในของ Wi-Fi นี้แปลงชื่อไปยัง IP เครื่อง UAT เท่านั้น ไม่มีเส้นทาง public, port forwarding หรือ tunnel ตรวจว่ากฎ firewall จำกัด HTTPS เฉพาะ IP ทดสอบที่อนุญาต รวมถึง IPv6 ถ้ามี ตรวจ listener ด้วย `Get-NetTCPConnection -State Listen | Where-Object LocalPort -In 443,3100,$expectedPort | Select-Object LocalAddress,LocalPort,OwningProcess` เปลี่ยน 3100 ตามใบงาน ตรวจ PID เทียบกับบริการจริง ห้ามเปิดพอร์ต Next.js หรือฐานออก LAN
3. ตรวจ proxy ที่อนุมัติให้ส่ง Host เดิมพร้อมพอร์ตถ้ามี ใช้ X-Forwarded-Proto เป็น https และ X-Forwarded-Host ตรงชื่อภายนอก ล้างค่า X-Forwarded-For ที่ผู้เรียกส่งมาแล้วใช้ IP ต้นทางที่เชื่อถือได้ ตรวจว่าไม่มีการ cache ข้อมูลเข้าใช้หรือ retry POST อัตโนมัติ ดู [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) และ [bind](https://caddyserver.com/docs/caddyfile/directives/bind) ถ้าใช้ Caddy
4. เชื่อม iPad กับ Wi-Fi ทดสอบ ตรวจวันเวลา ชื่อใน SAN และอายุใบรับรอง ต้องเชื่อถือได้ครบสาย หากใช้ CA ภายใน ให้ผู้ดูแลตรวจ fingerprint จากช่องทางแยกและจัดการ trust ตามนโยบายอุปกรณ์ กรณีติดตั้งเองที่ได้รับอนุมัติ ตรวจ Settings → General → About → Certificate Trust Settings ตาม [Apple](https://support.apple.com/en-us/102390) ห้ามข้ามคำเตือน ห้ามส่ง private key ลง iPad
5. เปิด Safari ปกติแบบเต็มจอ พิมพ์ชื่อ HTTPS ตามใบงานต่อท้าย /api/health แล้ว /login เมื่อเข้าแล้วเปิด /pos ตรวจว่า URL ไม่หลุดไปชื่ออื่นหรือ HTTP ใช้ [health](../app/api/health/route.ts) ตรวจความพร้อมเท่านั้น เพราะตรวจ SELECT 1 และไม่ระบุชื่อฐาน ตรวจ [session cookie](../lib/server/auth.ts) ผ่านพฤติกรรมรีโหลดและออกจากระบบ ห้ามปิด Secure เพื่อแก้ปัญหา
6. ถ้าเปิดไม่ได้ ตรวจ SSID, DNS, การแยกเครื่องลูกข่าย Wi-Fi และ ACL กับผู้ดูแล หาก 503 ให้หยุดตรวจข้อ 1 หาก login วนหรือ Server Action ถูกปฏิเสธ ตรวจ TLS และ forwarded headers ห้ามเปิดพอร์ตเพิ่มเพื่อเลี่ยงปัญหา

## 3. ข้อมูลและรายการตรวจ

ใช้ iPad จริง ปิดล็อกการหมุน ถอดคีย์บอร์ดภายนอก ใช้นิ้วและคีย์บอร์ดจอ เริ่มด้วยโปรไฟล์ทดสอบที่ยังไม่เลือกขนาดกระดาษ [ReceiptModal](../components/pos/ReceiptModal.tsx) จำค่าที่เคยเลือกไว้ ห้ามล้างข้อมูลส่วนตัวเพื่อทดสอบ บันทึกผลค่าเริ่มต้นในรอบแรกและคง A4 ในรอบสอง

เตรียมบัญชีจำลองผู้จัดการและแคชเชียร์ที่ไม่มีกะค้าง เครื่องควบคุมใช้ session แยก SKU จริงในระบบทดสอบที่นับชิ้นได้ 2 รหัส เช่น UAT-P และ UAT-L แยกต่อรอบ ราคา 120 บาทต่อชิ้น ไม่มีโปร ชุดสินค้า หรือจอง ไม่มีรายการอื่นในกะ ใช้บิลยาวจำลองที่มีอยู่ต่างกะและมีชื่อไทยหลายบรรทัด ห้ามใช้ข้อมูลลูกค้าจริง ตรวจตัวอย่าง A4 โดยไม่ส่งงานพิมพ์จริง หากต้องเลือกเครื่องให้ใช้เครื่องทดสอบที่อนุมัติตาม [Apple AirPrint](https://support.apple.com/en-us/109349) หากตรวจ A4 ไม่ได้ให้ระบุ BLOCKED

| ID | ขั้นตอน | Expected Result | หลักฐานขั้นต่ำ |
|---|---|---|---|
| N01 | ตรวจ build และฐานตามข้อ 1 | ทั้งสาม URL ตรงกัน SQL ยืนยัน ddpos_test, role และพอร์ตตามใบงาน | ผลตรวจที่ปิดข้อมูลลับและรหัส build |
| N02 | ตรวจ LAN ตามข้อ 2 | เปิดได้เฉพาะ HTTPS ภายในจากเครื่องที่อนุญาต แอปและฐานฟังเฉพาะ loopback | ผลตรวจ listener, DNS และขอบเขต firewall |
| N03 | เปิด /api/health และ /login ใน Safari | ไม่มีคำเตือน TLS ได้ HTTP 200 พร้อม status และ database เป็น ok จากนั้นเห็นหน้าเข้าใช้ | ภาพ URL ผล health และหน้า login ก่อนกรอก |
| N04 | เข้าเป็นผู้จัดการ รีโหลด ออกจากระบบแล้วเปิด /pos | รีโหลดยังอยู่ในระบบ หลังออกต้องเข้าสู่ระบบใหม่ | ภาพหน้าแรกหลังรีโหลดและหน้า login หลังออก |
| U01 | เข้าเป็นผู้จัดการ เปิดเมนู เลื่อนจนสุด เข้า Reports และ Settings แล้วกลับหน้าหลัก | ปุ่มสุดท้ายแตะได้ เมนูไม่บังเนื้อหา เข้าทั้งสองหน้าได้ | คลิปการเลื่อนและหัวข้อหน้าที่เปิด |
| U02 | ออกแล้วเข้าเป็นแคชเชียร์ ลอง /reports และ /settings โดยตรง | ถูกพาไปหน้าที่มีสิทธิ์ ไม่มีข้อมูลผู้จัดการ เข้า POS และกะตนเองได้ | ภาพเมนูและหน้าปลายทางทั้งสอง |
| U03 | เปิดกะใหม่ด้วยเงินจำลอง 1,000 บาท จดเลขกะและตรวจ SKU รอบนี้ | กะเปิดหนึ่งกะ สต็อก 2 จอง 0 พร้อมขาย 2 ยังไม่มีบิล | ภาพกะและสต็อก ผล SQL ก่อนขาย |
| U04 | ใช้คีย์บอร์ดบนจอค้นหา SKU ล้างคำค้น เลื่อนรายการ แตะสินค้าหนึ่งครั้ง | ค้นพบสินค้าถูกตัว แตะไม่โดนปุ่มข้างเคียง ตะกร้า 1 ชิ้น 120 บาท | คลิปค้นหาและเพิ่มสินค้า |
| U05 | เปิดตะกร้า เพิ่มเป็น 2 ลองเพิ่มเกิน 2 ลดเหลือ 1 เปิดล้างตะกร้าแล้วกดยกเลิก | รวม 240 บาทเมื่อมี 2 ชิ้น ห้ามเกินพร้อมขาย ยกเลิกแล้วยังมี 1 ชิ้น 120 บาท แถบล่างไม่บังปุ่ม | คลิปเปลี่ยนจำนวนและยกเลิก พร้อมภาพขอบล่าง |
| U06 | เปิดชำระเงิน ปิดด้วยปุ่มบนจอ เปิดใหม่ ลองรับ 100 บาท | ตะกร้าคงเดิม ระบบกันเงินไม่พอ ไม่มีบิลหรือสต็อกเปลี่ยน | ภาพกล่องชำระเงินและผล SQL |
| U07 | กรอก 150 บาท ค้างคีย์บอร์ด หมุนไปอีกแนวแล้วหมุนกลับ เลื่อนในกล่องชำระเงิน | จำนวนและเงินไม่หาย ทอน 30 บาท เห็นช่องรับเงินและเข้าถึงปุ่มยืนยันได้ ไม่มีส่วนถูกบังถาวร | คลิปสองแนวเห็นคีย์บอร์ดและปุ่ม |
| U08 | จำลองคำขอไปไม่ถึงตามข้อ 4A แตะยืนยันหนึ่งครั้ง | เห็นข้อผิดพลาด เงินและตะกร้าอยู่ครบ ไม่มีบิลหรือการตัดสต็อก | ภาพข้อความและผล SQL 0 บิล คงเหลือ 2 |
| U09 | คืนการเชื่อมต่อ หน่วงคำตอบตามข้อ 4B แตะยืนยันแล้วลองแตะซ้ำขณะรอ | ขึ้นกำลังชำระเงิน ปุ่มยืนยันถูกปิด รับคำขอชำระครั้งเดียว บันทึกหนึ่งบิล | คลิปสถานะรอ ตัวนับคำขอและผล SQL ก่อนทิ้งคำตอบ |
| U10 | ทิ้งคำตอบตามข้อ 4B ตรวจประวัติจากเครื่องควบคุมก่อนลองใหม่ | เห็นข้อความลองใหม่โดยไม่คิดเงินซ้ำ เงินยังเป็น 150 บาท พบหนึ่งบิล สต็อกเหลือ 1 | ภาพข้อความ เลขบิลและผล SQL ก่อน retry |
| U11 | คืนเครือข่าย กดยืนยันซ้ำในกล่องเดิมโดยไม่แก้ข้อมูล | ได้เลขบิลเดิม 120 บาท รับ 150 ทอน 30 ขาย รับเงิน ตัดสต็อก และ audit อย่างละ 1 | คลิปจนเห็นบิลและผล SQL เทียบก่อนและหลัง retry |
| U12 | ตรวจบิลสั้น เปิด Print Receipt ดูตัวอย่าง A4 แล้วยกเลิก | ค่าเริ่มต้น A4 เมื่อไม่มีค่าบันทึกไว้ หน้าเดียว ภาษาไทย จำนวน ยอดและท้ายบิลครบ ไม่มีปุ่มแอปหรือหน้าว่าง | ภาพตัวเลือก A4 และภาพเต็มหน้าพร้อมเลขบิล |
| U13 | ปิดบิล ตรวจตะกร้า เปิด Transactions เลือกบิลเดิมและพิมพ์ซ้ำ | ตะกร้าว่าง เห็น สำเนา (REPRINT) เลขบิลและยอดเดิม ไม่มีการขายเพิ่ม | ภาพตะกร้า สำเนา A4 และผล SQL หลังพิมพ์ |
| U14 | ตรวจยอดเงินสด ปิดกะด้วย 1,120 บาท | ยอดคาดหมาย 1,120 บาท ผลต่าง 0 กะปิด สต็อกเหลือ 1 | ภาพยอดก่อนปิดและผลปิดกะพร้อมเลขกะ |
| U15 | ผู้จัดการเปิดบิลยาวจากประวัติ ตรวจตัวอย่าง A4 ทุกหน้าเทียบรายการต้นฉบับ | อย่างน้อย 2 หน้า รายการไม่ขาดหรือซ้ำ ภาษาไทยและยอดครบ ไม่มีปุ่มหรือหน้าว่าง | ภาพทุกหน้าและต้นฉบับ ระบุรอยต่อหน้า |
| N05 | ออกจากระบบและเก็บงานตามข้อ 6 | ออกจากบัญชีทดสอบครบ คืนค่าช่องทางชั่วคราว ยอดตรงทั้งสองรอบ | บันทึกเวลา ผู้ตรวจ และผลกระทบยอดสุดท้าย |

## 4. จำลองการส่งและลองใหม่อย่างควบคุมได้

**4A ก่อนถึงเซิร์ฟเวอร์** หลังกรอกเงิน ให้ผู้ควบคุมใช้เครื่องมือจำลองเครือข่ายของ UAT ที่อนุมัติอยู่แล้ว ปฏิเสธเฉพาะ POST ชำระเงินครั้งถัดไปจาก iPad ที่ /pos ก่อนส่งต่อ ตรวจตัวนับฝั่ง upstream เป็นศูนย์และ SQL ตามข้อ 5 ถ้าพบบิลแล้วให้หยุด ห้ามใช้ผลนี้แทนกรณี 4B

**4B หลังบันทึก** ใช้ตัวจำลองแบบครั้งเดียวที่ผูกกับเครื่องทดสอบและคำขอชำระเท่านั้น ส่ง POST ถึงแอปหนึ่งครั้ง กักคำตอบก่อนส่งกลับ iPad ขณะรอให้ตรวจ U09 จากอีกเครื่อง เมื่อเห็นบิลที่ commit แล้วจึงทิ้งคำตอบและจบการเชื่อมต่อของคำขอนั้น คืนเส้นทางปกติแล้วทำ U10–U11 โดยคงหน้าเดิม บัญชีเดิม จำนวนและยอดเดิม อ้างอิง [ขั้นตอนทดสอบอัตโนมัติ](../tests/e2e/pos-workflow.spec.ts) และ [การใช้ request ID ใน POS](../components/pos/PosClient.tsx)

ห้ามปิด Wi-Fi สุ่มเพื่อสรุปว่าบันทึกแล้ว ห้ามสร้างบิลใหม่ รีโหลด เปลี่ยนตะกร้า หรือรับเงินซ้ำ หากไม่มีเครื่องมือที่แยกจังหวะได้ให้บันทึก BLOCKED พร้อมข้อจำกัด ไม่ติดตั้ง proxy ดักข้อมูลบนอุปกรณ์ หากพบยอดซ้ำให้หยุด เก็บหลักฐาน และส่งผู้จัดการตรวจ ไม่ void หรือลบหลักฐานเอง

## 5. หลักฐานจากฐานทดสอบ

ใช้ psql ใน session ที่ผ่านข้อ 1 ใส่เลขกะภายในจากผู้ตรวจและ SKU ของรอบนี้ อ่านทั้งกะเพื่อจับบิลซ้ำแม้ได้เลขใหม่ เก็บผลแต่ละครั้งโดยไม่เปิด transaction ค้างข้ามการแตะบน iPad

```sql
\prompt 'UAT Shift.id: ' shift
\prompt 'UAT SKU: ' sku
BEGIN READ ONLY;
SELECT id, status, "openingCashMinor", "expectedCashMinor", "differenceMinor"
FROM "Shift" WHERE id = :'shift';
SELECT sku, "stockQty" FROM "Product" WHERE sku = :'sku';
SELECT count(*) AS bills FROM "Sale" WHERE "shiftId" = :'shift';
SELECT s."invoiceNo", s.status, s."totalMinor", p.method,
       p."amountMinor", p."receivedMinor", p."changeMinor",
       (SELECT count(*) FROM "Payment" x WHERE x."saleId" = s.id) AS payments,
       (SELECT count(*) FROM "InventoryMovement" m
         WHERE m."saleId" = s.id AND m.reason = 'SALE') AS moves,
       (SELECT sum(m.delta) FROM "InventoryMovement" m JOIN "Product" t ON t.id = m."productId"
         WHERE m."saleId" = s.id AND m.reason = 'SALE' AND t.sku = :'sku') AS qty_delta,
       (SELECT count(*) FROM "AuditLog" a WHERE a."entityId" = s.id
         AND a."entityType" = 'Sale' AND a.action = 'SALE_COMPLETED') AS audits
FROM "Sale" s LEFT JOIN "Payment" p ON p."saleId" = s.id WHERE s."shiftId" = :'shift';
COMMIT;
```

ต้องพบกะและ SKU อย่างละหนึ่งแถว ตรวจหน่วยสตางค์ตาม [schema](../prisma/schema.prisma) และ [checkout](../modules/sales/service.ts) ก่อนส่งและหลัง 4A ต้องได้ bills 0 หลัง 4B ก่อนและหลัง retry รวมถึงหลังพิมพ์ซ้ำต้องได้ bills 1 เลขเดิม COMPLETED, CASH, total และ amount 12000, received 15000, change 3000, payments/moves/audits อย่างละ 1, qty_delta −1 และ stockQty 1 หลังปิดกะ opening 100000, expected 112000, difference 0

## 6. สรุปและเก็บงาน

- [ ] เก็บไฟล์ตาม RunID/แนว/Case พร้อมเวลาไทย กรอกผลจริงและลิงก์ใน CSV ปิดบังรหัสผ่าน cookie token ข้อมูลส่วนตัว URL ฐานและคีย์ ห้ามเก็บ request body หรือ HAR ดิบ
- [ ] รายแถวใช้ PASS เมื่อมีหลักฐานครบ, FAIL เมื่อผิดคาด, BLOCKED เมื่อขาดอุปกรณ์หรือเครื่องมือ, NOT RUN เมื่อยังไม่ทดสอบ บันทึก defect ขั้นตอนทำซ้ำและผล retest แยกรอบ ไม่ทับหลักฐานเดิม
- [ ] ออกจากระบบทั้งสองเครื่อง ผู้ดูแลคืนค่าเฉพาะช่องทางทดสอบชั่วคราวและการจำลองเครือข่ายที่เปิดไว้ตามใบงาน ตรวจว่าไม่มีสิทธิ์ชั่วคราวค้าง ห้ามหยุดระบบร้านหรือล้างฐาน
- [ ] สรุป PASS ___ / FAIL ___ / BLOCKED ___ / NOT RUN ___ รวม 35 ผู้ทบทวน ______ วันที่ ______ อ้างอิงหลักฐาน ______
- [ ] หากเลือกทดสอบ ให้ผู้ทบทวนตรวจหลักฐานทุกแถวก่อนลงผล AC-11b การรับผล UAT ไม่อนุมัติการขึ้นระบบจริง
