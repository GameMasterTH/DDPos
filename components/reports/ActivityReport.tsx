import { panelStyle } from "@/components/ui/styles";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb } from "@/lib/currency";
import type { SalesReportDTO } from "@/modules/reports/service";
import ReportTable from "./ReportTable";

type Activity = SalesReportDTO["activity"];

const integers = new Intl.NumberFormat(DEFAULT_LOCALE, { maximumFractionDigits: 0 });
const timestamp = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
  dateStyle: "medium", timeStyle: "short", timeZone: DEFAULT_TIMEZONE,
});
const cashColumns = ["ยอดขาย", "คืนเงิน", "ยอดสุทธิ"];

function exactThb(minor: string) {
  const value = BigInt(minor);
  const zero = BigInt(0);
  const hundred = BigInt(100);
  const absolute = value < zero ? -value : value;
  return `${value < zero ? "-" : ""}฿${integers.format(absolute / hundred)}.${(absolute % hundred).toString().padStart(2, "0")}`;
}

function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-canvas px-3 py-2.5 [overflow-wrap:anywhere]">
      <dt className="text-sm font-semibold text-muted">{label}</dt>
      <dd className="mt-1 text-lg font-bold tabular-nums text-ink">{value}</dd>
      {note && <dd className="mt-1 text-xs text-muted">{note}</dd>}
    </div>
  );
}

export default function ActivityReport({ activity, shifts }: {
  activity: Activity;
  shifts: SalesReportDTO["byShift"];
}) {
  const { byDay, drawers, cost, demand, stock } = activity;
  const shiftNames = new Map(shifts.map(shift => [shift.shiftId, shift.cashierName]));
  const grossProfit = cost.profitMinor;
  const costBasis = cost.basis === "INGREDIENT_ONLY" ? "ต้นทุนวัตถุดิบ" : cost.basis;

  return (
    <>
      <section className={panelStyle + " grid gap-3 p-4"} aria-labelledby="realized-sales-heading">
        <h2 id="realized-sales-heading" className="font-bold">ยอดขายและยอดคืนจริง</h2>
        <dl className="grid gap-2 sm:grid-cols-3">
          <Metric label="ยอดขายตามวันที่ขาย" value={formatThb(activity.soldMinor)}
            note="หลังส่วนลด รวมบิลที่คืนเงินในภายหลัง" />
          <Metric label="ยอดคืนตามวันที่คืนเงิน" value={formatThb(activity.refundMinor)} />
          <Metric label="ยอดสุทธิในช่วงที่เลือก" value={formatThb(activity.netMinor)} note="ยอดขายหักยอดคืน" />
        </dl>
      </section>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <ReportTable title="ยอดขายและคืนเงินรายวัน" columns={["วันที่ (เวลาไทย)", ...cashColumns]} numeric={3}
          empty="ไม่พบยอดขายหรือยอดคืนในช่วงที่เลือก"
          rows={byDay.map(row => ({
            key: row.date, cells: [row.date, formatThb(row.soldMinor), formatThb(row.refundMinor),
              formatThb(row.soldMinor - row.refundMinor)],
          }))} />
        <ReportTable title="เงินสดขายและคืนตามกะ" columns={["กะที่รับหรือจ่ายเงิน", ...cashColumns]} numeric={3}
          empty="ไม่พบเงินสดขายหรือคืนในช่วงที่เลือก"
          rows={drawers.map(row => ({
            key: row.shiftId ?? "unassigned",
            cells: [
              row.shiftId ? (
                <span className="grid gap-0.5">
                  {row.cashierName ?? shiftNames.get(row.shiftId)}
                  <span className="break-all font-mono text-xs text-muted">{row.shiftId}</span>
                </span>
              ) : "ไม่ระบุกะ",
              formatThb(row.salesMinor), formatThb(row.refundMinor), formatThb(row.netMinor),
            ],
          }))}>
          <p className="px-4 py-2 text-xs text-muted">
            นับเงินที่รับในกะขายและเงินที่คืนในกะคืน รายการไม่ระบุกะรวมบิลเก่าที่ไม่มีหลักฐานยืนยันการจ่ายจากกะ
          </p>
        </ReportTable>
      </div>

      <section className={panelStyle + " grid gap-3 p-4"} aria-labelledby="cost-report-heading">
        <div>
          <h2 id="cost-report-heading" className="font-bold">ต้นทุนขายและกำไรขั้นต้น</h2>
          <p className="mt-1 text-sm text-muted">
            {cost.effectiveAt
              ? <>เริ่มเก็บต้นทุน <time dateTime={cost.effectiveAt}>{timestamp.format(new Date(cost.effectiveAt))}</time> เวลาไทย</>
              : "ยังไม่มีวันเริ่มเก็บต้นทุนที่ตรวจสอบแล้ว"}
            {costBasis && ` · ฐานการประเมิน ${costBasis}`}
          </p>
          <p className="mt-1 text-xs text-muted">นับรายการตามเหตุการณ์ขายและคืนเงินในช่วงที่เลือก</p>
        </div>
        <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Metric label="รายการที่มีต้นทุน" value={integers.format(cost.knownLines)}
            note={cost.knownLines ? `ต้นทุนที่บันทึก ${exactThb(cost.knownCostMinor)}` : undefined} />
          <Metric label="รายการที่ไม่ทราบต้นทุน" value={integers.format(cost.unknownLines)} />
          <Metric label="กำไรขั้นต้น" value={grossProfit === null ? "ไม่แสดง" : exactThb(grossProfit)} />
          <Metric label="อัตรากำไรขั้นต้น" value={cost.marginPercent === null ? "ไม่แสดง" : `${cost.marginPercent}%`} />
        </dl>
        {cost.unknownLines > 0 && (
          <p className="text-sm text-muted">ช่วงนี้มีรายการที่ไม่ทราบต้นทุน จึงยังคำนวณกำไรขั้นต้นไม่ได้</p>
        )}
        {cost.unknownLines === 0 && grossProfit === null && (
          <p className="text-sm text-muted">กำไรจะแสดงเมื่อมีรายการขายและตรวจสอบต้นทุนครอบคลุมช่วงที่เลือก</p>
        )}
      </section>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <section className={panelStyle + " grid gap-3 p-4"} aria-labelledby="order-demand-heading">
          <div>
            <h2 id="order-demand-heading" className="font-bold">ออร์เดอร์ตามวันนัดรับ</h2>
            <p className="mt-1 text-sm text-muted">คำสั่งซื้อที่ยังเปิดอยู่ในช่วงวันที่เลือก</p>
          </div>
          <dl className="grid gap-2 sm:grid-cols-3">
            <Metric label="ฉบับร่าง" value={integers.format(demand.pending)} />
            <Metric label="ยืนยันแล้ว รอจัดจอง" value={integers.format(demand.unallocated)} />
            <Metric label="จัดจองแล้ว รอเตรียม" value={integers.format(demand.allocated)} />
            <Metric label="พร้อมรับ" value={integers.format(demand.ready)} />
          </dl>
        </section>
        <section className={panelStyle + " grid gap-3 p-4"} aria-labelledby="production-report-heading">
          <div>
            <h2 id="production-report-heading" className="font-bold">ผลผลิตและของเสีย</h2>
            <p className="mt-1 text-sm text-muted">ยอดตามแผนอ้างอิงวันที่วางแผน ผลผลิตและของเสียอ้างอิงวันที่ปิดรอบ</p>
          </div>
          <dl className="grid gap-2 sm:grid-cols-2">
            <Metric label="จำนวนตามแผน" value={integers.format(demand.plannedUnits)} />
            <Metric label="ผลผลิตที่ขายได้" value={integers.format(demand.producedUnits)} />
            <Metric label="ของเสีย" value={integers.format(demand.wasteUnits)} />
            <Metric label="ต้นทุนรอบที่ไม่มีผลผลิตขายได้" value={exactThb(demand.lossMinor)} />
          </dl>
        </section>
      </div>

      <ReportTable title="สต็อกและยอดจองปัจจุบัน"
        columns={["SKU", "สินค้า", "คงเหลือจริง", "จองแล้ว", "พร้อมขาย"]} numeric={3}
        empty="ไม่พบสินค้าที่นับสต็อก"
        rows={stock.map(row => ({
          key: row.sku, cells: [row.sku, row.name, integers.format(row.onHand),
            integers.format(row.reserved), integers.format(row.available)],
        }))}>
        <p className="px-4 py-2 text-xs text-muted">ยอดขณะเปิดรายงาน ไม่ขึ้นกับช่วงวันที่เลือก</p>
      </ReportTable>
    </>
  );
}
