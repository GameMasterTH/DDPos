"use client";

import { useRef, useState, useTransition, type FormEvent, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, ChevronDown, CircleX, ClipboardList, ListFilter, PackageCheck, PackagePlus, Plus, RotateCcw, Search, Trash2, Truck, TriangleAlert, X } from "lucide-react";
import StatusPill from "@/components/products/StatusPill";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb, parseBahtToMinor } from "@/lib/currency";
import {
  cancelStockReceiptAction,
  createStockReceiptDraftAction,
  createSupplierAction,
  postStockReceiptAction,
  setSupplierActiveAction,
} from "@/modules/suppliers/actions";
import { MAX_STOCK_RECEIPT_LINE_TOTAL_MINOR, MAX_STOCK_RECEIPT_QTY } from "@/modules/suppliers/schema";
import type { LowStockProductDTO, StockReceiptDTO, SupplierDTO } from "@/modules/suppliers/service";
import ReceivingDialog from "./ReceivingDialog";
import ReceivingTable, { actionCell, ReceivingCell, rowStyle } from "./ReceivingTable";
import { dangerButton, iconButton, inputStyle, labelStyle, primaryButton, rowAction, secondaryButton } from "./styles";

interface ReceivingClientProps {
  suppliers: SupplierDTO[];
  receipts: StockReceiptDTO[];
  lowStockProducts: LowStockProductDTO[];
  products: {
    id: string;
    sku: string;
    name: string;
    stockQty: number;
    reservedQty: number;
    availableQty: number;
    isBundle?: boolean;
  }[];
}

interface DraftLine {
  key: number;
  productId: string;
  qty: string;
  cost: string;
}

const tabs = [
  { id: "receipts", label: "เอกสารรับสินค้า", placeholder: "ค้นหาเลขที่เอกสาร ผู้จำหน่าย หรือสินค้า", Icon: ClipboardList },
  { id: "suppliers", label: "ผู้จำหน่าย", placeholder: "ค้นหาชื่อ ผู้ติดต่อ หรือเบอร์โทรศัพท์", Icon: Truck },
  { id: "low-stock", label: "สินค้าใกล้หมด", placeholder: "ค้นหาชื่อสินค้า SKU หรือหมวดหมู่", Icon: TriangleAlert },
] as const;
type Tab = typeof tabs[number]["id"];
const receiptStatus = {
  DRAFT: { label: "ฉบับร่าง", color: "bg-warning-bg text-warning" },
  RECEIVED: { label: "รับเข้าแล้ว", color: "bg-success-bg text-success" },
  CANCELLED: { label: "ยกเลิกแล้ว", color: "bg-[#EFEBE7] text-[#5F554F]" },
};
const modalTitle = {
  draft: "สร้างเอกสารรับสินค้า",
  supplier: "เพิ่มผู้จำหน่าย",
  post: "ยืนยันรับเข้าสต็อก",
  cancel: "ยืนยันยกเลิกฉบับร่าง",
};

function dateLabel(value: string) {
  return new Date(value).toLocaleString(DEFAULT_LOCALE, { timeZone: DEFAULT_TIMEZONE });
}

function matches(query: string, ...values: string[]) {
  return values.some(value => value.normalize("NFC").toLowerCase().includes(query));
}

type Modal = { kind: "draft"; productId?: string } | { kind: "supplier" } |
  { kind: "post" | "cancel"; receipt: StockReceiptDTO };

export default function ReceivingClient({ suppliers, receipts, lowStockProducts, products }: ReceivingClientProps) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("receipts");
  const [searches, setSearches] = useState<Record<Tab, string>>({ receipts: "", suppliers: "", "low-stock": "" });
  const [status, setStatus] = useState<StockReceiptDTO["status"] | "all">("all");
  const [showInactive, setShowInactive] = useState(false);
  const [modal, setModal] = useState<Modal | null>(null);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const inFlight = useRef(false);
  const trigger = useRef<HTMLElement | null>(null);
  const tabList = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const eligibleProducts = products.filter(product => !product.isBundle);
  const activeSuppliers = suppliers.filter(supplier => supplier.active);
  const query = searches[tab].normalize("NFC").trim().toLowerCase();
  const shownReceipts = receipts.filter(receipt =>
    (status === "all" || receipt.status === status) &&
    matches(query, receipt.receiptNo, receipt.supplierNameSnapshot, ...receipt.items.flatMap(item => [item.nameSnapshot, item.skuSnapshot])),
  );
  const shownSuppliers = suppliers.filter(supplier =>
    (showInactive || supplier.active) && matches(query, supplier.name, supplier.contactName, supplier.phone),
  );
  const bundleIds = new Set(products.filter(product => product.isBundle).map(product => product.id));
  const reorderStock = lowStockProducts.filter(item => !bundleIds.has(item.id));
  const shownStock = reorderStock.filter(item => matches(query, item.name, item.sku, item.category));
  const activeTab = tabs.find(item => item.id === tab)!;
  const hasFilters = Boolean(query) || (tab === "receipts" && status !== "all") || (tab === "suppliers" && showInactive);
  const canCreate = tab === "suppliers" || eligibleProducts.length > 0;
  const createTitle = tab === "suppliers" ? modalTitle.supplier : modalTitle.draft;

  function changeSearch(value: string) {
    setSearches(previous => ({ ...previous, [tab]: value }));
  }

  function clearFilters() {
    changeSearch("");
    if (tab === "receipts") setStatus("all");
    if (tab === "suppliers") setShowInactive(false);
    searchInput.current?.focus();
  }

  function open(next: Modal, element: HTMLElement) {
    trigger.current = element;
    setError("");
    setFeedback("");
    setModal(next);
  }

  function close() {
    setError("");
    setModal(null);
    requestAnimationFrame(() => {
      if (trigger.current?.isConnected && !trigger.current.matches(":disabled")) trigger.current.focus();
      else tabList.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    });
  }

  function execute(work: () => Promise<string | null>, dismiss = true) {
    if (inFlight.current) return;
    inFlight.current = true;
    setError("");
    setFeedback("");
    startTransition(async () => {
      try {
        const message = await work();
        if (!message) return;
        if (dismiss) close();
        setFeedback(message);
        router.refresh();
      } catch {
        setError("ดำเนินการไม่สำเร็จ กรุณาลองอีกครั้ง");
      } finally {
        inFlight.current = false;
      }
    });
  }

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : event.key === "ArrowRight" ? (index + 1) % tabs.length
        : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length : null;
    if (next === null) return;
    event.preventDefault();
    const { id } = tabs[next];
    setTab(id);
    document.getElementById("receiving-tab-" + id)?.focus();
  }

  return (
    <div className="mx-auto flex min-w-0 w-full max-w-[1600px] flex-col gap-4 px-4 py-5 text-ink sm:px-6 md:h-full md:min-h-[24rem] lg:px-8">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight sm:text-[28px]">รับสินค้าเข้า</h1>
        <button type="button" className={primaryButton + " min-h-[42px] shadow-sm"} disabled={pending || !canCreate}
          onClick={event => open({ kind: tab === "suppliers" ? "supplier" : "draft" }, event.currentTarget)}>
          <Plus size={18} strokeWidth={2.2} aria-hidden /> {createTitle}
        </button>
      </header>

      <div ref={tabList} role="tablist" aria-label="จัดการการรับสินค้า"
        className="scrollbar-subtle inline-flex max-w-full shrink-0 gap-1 self-start overflow-x-auto rounded-xl border border-border-warm bg-[#F1ECE7] p-1">
        {tabs.map(({ id, label, Icon }, index) => (
          <button key={id} type="button" role="tab" id={"receiving-tab-" + id} aria-controls={tab === id ? "receiving-panel-" + id : undefined}
            aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} onKeyDown={event => handleTabKey(event, index)}
            className={`relative inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[9px] border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:-outline-offset-2 sm:gap-2 sm:px-3.5 sm:text-sm ${
              tab === id
                ? "border-border-warm bg-surface text-ink shadow-sm after:absolute after:inset-x-3 after:bottom-0 after:border-b-2 after:border-primary"
                : "border-transparent text-[#5F554F] hover:bg-white/60 hover:text-ink"
            }`}>
            <Icon strokeWidth={1.9} aria-hidden className={`size-3.5 max-[359px]:hidden sm:size-4 ${tab === id ? "text-primary" : "text-muted"}`} /> {label}
          </button>
        ))}
      </div>

      {(feedback || (error && !modal)) && (
        <div role={error && !modal ? "alert" : "status"} className={`flex shrink-0 items-start justify-between gap-3 rounded-[10px] border px-4 py-3 text-sm ${
          error && !modal ? "border-danger/25 bg-danger-bg text-danger" : "border-success/25 bg-success-bg text-success"
        }`}>
          <span>{error && !modal ? error : feedback}</span>
          <button type="button" aria-label="ปิดการแจ้งเตือน" onClick={() => { setFeedback(""); setError(""); }}
            className="shrink-0 cursor-pointer rounded p-0.5 opacity-75 transition-opacity hover:opacity-100">
            <X size={16} aria-hidden />
          </button>
        </div>
      )}

      <section role="tabpanel" id={"receiving-panel-" + tab} aria-labelledby={"receiving-tab-" + tab} className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        <div className="flex shrink-0 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:max-w-[380px]">
            <Search className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" size={16} aria-hidden />
            <input ref={searchInput} aria-label={"ค้นหา" + activeTab.label} placeholder={activeTab.placeholder}
              value={searches[tab]} onChange={event => changeSearch(event.target.value)} className={inputStyle + " h-10 pl-9 pr-10"} />
            {searches[tab] && (
              <button type="button" aria-label="ล้างคำค้นหา"
                className="absolute top-1/2 right-2 inline-flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-canvas hover:text-ink"
                onClick={() => { changeSearch(""); searchInput.current?.focus(); }}>
                <X size={15} aria-hidden />
              </button>
            )}
          </div>
          <div role="group" aria-label="ตัวกรองและการดำเนินการ" className="flex flex-wrap items-center gap-2">
            {tab === "receipts" && (
              <div className="relative flex items-center">
                <ListFilter size={15} aria-hidden className="pointer-events-none absolute left-3 text-muted" />
                <select aria-label="กรองสถานะเอกสาร" value={status}
                  onChange={event => setStatus(event.target.value as typeof status)}
                  className={inputStyle + " h-10 cursor-pointer appearance-none pl-9 pr-8 font-medium hover:bg-canvas"}>
                  <option value="all">สถานะ: ทั้งหมด</option>
                  {Object.entries(receiptStatus).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
                </select>
                <ChevronDown size={14} aria-hidden className="pointer-events-none absolute right-2.5 text-muted" />
              </div>
            )}
            {tab === "suppliers" && (
              <button type="button" aria-pressed={showInactive} onClick={() => setShowInactive(!showInactive)}
                className={secondaryButton + " aria-pressed:border-primary aria-pressed:bg-surface-warm"}>
                <Archive size={15} aria-hidden className={showInactive ? "text-primary" : "text-muted"} />
                {showInactive ? "ซ่อนผู้จำหน่ายที่ปิดใช้งาน" : "แสดงผู้จำหน่ายที่ปิดใช้งาน"}
              </button>
            )}
            {tab === "low-stock" && <p className="text-xs text-muted">เทียบจำนวนพร้อมขายหลังหักยอดจองกับเกณฑ์ใกล้หมด</p>}
            {hasFilters && (
              <button type="button" className={secondaryButton + " text-primary"} onClick={clearFilters}>
                <RotateCcw size={14} aria-hidden /> ล้างตัวกรอง
              </button>
            )}
          </div>
        </div>
        {tab === "receipts" && (
          <ReceivingTable label="ตารางเอกสารรับสินค้า" columns={["เลขที่เอกสาร", "ผู้จำหน่าย", "สถานะ", "รายการสินค้า", "วันที่", "การดำเนินการ"]}
            count={shownReceipts.length} total={receipts.length} filtered={hasFilters} empty="ยังไม่มีเอกสารรับสินค้า" Icon={ClipboardList}>
            {shownReceipts.map(receipt => {
              const badge = receiptStatus[receipt.status];
              return (
                <tr key={receipt.id} role="row" className={rowStyle}>
                  <ReceivingCell className="font-semibold">
                    {receipt.receiptNo}
                    {receipt.note && <p className="mt-0.5 text-xs font-normal text-muted">{receipt.note}</p>}
                  </ReceivingCell>
                  <ReceivingCell label="ผู้จำหน่าย" className="max-md:col-span-2">{receipt.supplierNameSnapshot || "—"}</ReceivingCell>
                  <ReceivingCell className="max-md:col-start-2 max-md:row-start-1 max-md:text-right">
                    <span className={"inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold leading-none whitespace-nowrap " + badge.color}>
                      {badge.label}
                    </span>
                  </ReceivingCell>
                  <ReceivingCell label="รายการสินค้า" className="max-md:col-span-2">
                    <ul className="space-y-1">
                      {receipt.items.map(item => (
                        <li key={item.id} className="tabular-nums">
                          {item.nameSnapshot} <span className="text-xs text-muted">({item.skuSnapshot})</span> × {item.qty}
                          {item.totalCostMinor !== null && <span className="text-xs text-muted"> รวม {formatThb(item.totalCostMinor)}</span>}
                          {item.unitCostMinor !== null && <span className="text-xs text-muted"> @ {formatThb(item.unitCostMinor)}</span>}
                        </li>
                      ))}
                    </ul>
                  </ReceivingCell>
                  <ReceivingCell className="max-md:col-span-2 text-xs text-muted md:whitespace-nowrap">
                    <div>สร้าง {dateLabel(receipt.createdAt)}</div>
                    {receipt.postedAt && <div>รับเข้า {dateLabel(receipt.postedAt)}</div>}
                    {receipt.cancelledAt && <div>ยกเลิก {dateLabel(receipt.cancelledAt)}</div>}
                  </ReceivingCell>
                  <ReceivingCell className={actionCell}>
                    {receipt.status === "DRAFT" ? (
                      <div className="flex flex-wrap items-center justify-end gap-1.5 md:min-w-[12.5rem]">
                        <button type="button" className={rowAction + " text-danger hover:bg-danger-bg/65"} disabled={pending}
                          onClick={event => open({ kind: "cancel", receipt }, event.currentTarget)}>
                          <CircleX size={14} aria-hidden /> ยกเลิกฉบับร่าง
                        </button>
                        <button type="button" className={rowAction + " text-success hover:bg-success-bg/65"} disabled={pending}
                          onClick={event => open({ kind: "post", receipt }, event.currentTarget)}>
                          <PackageCheck size={14} aria-hidden /> รับเข้าสต็อก
                        </button>
                      </div>
                    ) : <span className="text-xs whitespace-nowrap text-muted">อ่านอย่างเดียว</span>}
                  </ReceivingCell>
                </tr>
              );
            })}
          </ReceivingTable>
        )}
        {tab === "suppliers" && (
          <ReceivingTable label="ตารางผู้จำหน่าย" columns={["ชื่อ", "ผู้ติดต่อ", "โทรศัพท์", "หมายเหตุ", "สถานะ", "การดำเนินการ"]}
            count={shownSuppliers.length} total={suppliers.length} filtered={hasFilters} empty={suppliers.length ? "ยังไม่มีผู้จำหน่ายที่ใช้งานอยู่" : "ยังไม่มีผู้จำหน่าย"} Icon={Truck}>
            {shownSuppliers.map(supplier => (
              <tr key={supplier.id} role="row" className={rowStyle}>
                <ReceivingCell className="font-semibold">{supplier.name}</ReceivingCell>
                <ReceivingCell label="ผู้ติดต่อ">{supplier.contactName || "—"}</ReceivingCell>
                <ReceivingCell label="โทรศัพท์" className="tabular-nums">{supplier.phone || "—"}</ReceivingCell>
                <ReceivingCell label="หมายเหตุ" className="max-md:col-span-2 text-muted">{supplier.note || "—"}</ReceivingCell>
                <ReceivingCell className="max-md:col-start-2 max-md:row-start-1 max-md:text-right">
                  <StatusPill active={supplier.active} />
                </ReceivingCell>
                <ReceivingCell className={actionCell + " text-right"}>
                  <button type="button" className={rowAction + (supplier.active ? " text-danger hover:bg-danger-bg/65" : " text-success hover:bg-success-bg/65")}
                    disabled={pending} onClick={() => execute(async () => {
                      const result = await setSupplierActiveAction({ id: supplier.id, active: !supplier.active });
                      if (!result.ok) { setError(result.message); return null; }
                      return (result.data.active ? "เปิดใช้งาน " : "ปิดใช้งาน ") + result.data.name + " แล้ว";
                    }, false)}>
                    {supplier.active ? <Archive size={14} aria-hidden /> : <ArchiveRestore size={14} aria-hidden />}
                    {supplier.active ? "ปิดใช้งาน" : "เปิดใช้งาน"}
                  </button>
                </ReceivingCell>
              </tr>
            ))}
          </ReceivingTable>
        )}
        {tab === "low-stock" && (
          <ReceivingTable label="ตารางสินค้าใกล้หมด" columns={["สินค้า", "SKU", "หมวดหมู่", "พร้อมขาย", "เกณฑ์ใกล้หมด", "ราคาขาย", "การดำเนินการ"]}
            count={shownStock.length} total={reorderStock.length} filtered={hasFilters} empty="ไม่มีสินค้าใกล้หมด" Icon={TriangleAlert}>
            {shownStock.map(item => (
              <tr key={item.id} role="row" className={rowStyle}>
                <ReceivingCell className="max-md:col-span-2 font-semibold">{item.name}</ReceivingCell>
                <ReceivingCell label="SKU"><span className="font-mono text-xs text-muted">{item.sku}</span></ReceivingCell>
                <ReceivingCell label="หมวดหมู่">{item.category}</ReceivingCell>
                <ReceivingCell label="พร้อมขาย" className="tabular-nums">
                  <span className={item.availableQty <= 0 ? "font-semibold text-danger" : "font-semibold text-warning"}>
                    {item.availableQty.toLocaleString(DEFAULT_LOCALE)} {item.unitName}
                  </span>
                  <span className="block text-xs text-muted">
                    คงเหลือจริง {item.stockQty.toLocaleString(DEFAULT_LOCALE)} · จอง {item.reservedQty.toLocaleString(DEFAULT_LOCALE)}
                  </span>
                </ReceivingCell>
                <ReceivingCell label="เกณฑ์ใกล้หมด" className="tabular-nums">{item.lowStockThreshold.toLocaleString(DEFAULT_LOCALE)} {item.unitName}</ReceivingCell>
                <ReceivingCell label="ราคาขาย" className="tabular-nums">{formatThb(item.priceMinor)}</ReceivingCell>
                <ReceivingCell className={actionCell + " text-right"}>
                  <button type="button" className={rowAction + " text-primary hover:bg-surface-warm/50"}
                    disabled={pending || !eligibleProducts.some(product => product.id === item.id)}
                    onClick={event => open({ kind: "draft", productId: item.id }, event.currentTarget)}>
                    <PackagePlus size={14} aria-hidden /> รับสินค้า
                  </button>
                </ReceivingCell>
              </tr>
            ))}
          </ReceivingTable>
        )}
      </section>
      {modal && <ReceivingDialog title={modalTitle[modal.kind]} wide={modal.kind === "draft"} pending={pending} error={error} onClose={close}>
        {modal.kind === "draft" && <ReceiptDraftForm products={eligibleProducts} suppliers={activeSuppliers} initialProduct={modal.productId}
          pending={pending} onClose={close} onError={setError} onSubmit={input => execute(async () => {
            const result = await createStockReceiptDraftAction(input);
            if (!result.ok) { setError(result.message); return null; }
            setTab("receipts");
            setSearches(previous => ({ ...previous, receipts: "" }));
            setStatus("all");
            return "สร้างฉบับร่าง " + result.data.receiptNo + " แล้ว";
          })} />}
        {modal.kind === "supplier" && <form className="space-y-4" onSubmit={event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const name = String(fields.get("name") ?? "").trim();
          if (!name) { setError("กรุณาระบุชื่อผู้จำหน่าย"); return; }
          execute(async () => {
            const result = await createSupplierAction({ name, contactName: String(fields.get("contact") ?? "").trim(), phone: String(fields.get("phone") ?? "").trim(), note: String(fields.get("note") ?? "").trim() });
            if (!result.ok) { setError(result.message); return null; }
            setSearches(previous => ({ ...previous, suppliers: "" }));
            return "เพิ่มผู้จำหน่าย " + result.data.name + " แล้ว";
          });
        }}>
          <label className={labelStyle}>ชื่อผู้จำหน่าย
            <input name="name" data-initial-focus required maxLength={120} className={inputStyle} disabled={pending} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelStyle}>ผู้ติดต่อ<input name="contact" maxLength={120} className={inputStyle} disabled={pending} /></label>
            <label className={labelStyle}>โทรศัพท์<input name="phone" type="tel" maxLength={40} className={inputStyle} disabled={pending} /></label>
          </div>
          <label className={labelStyle}>หมายเหตุ<textarea name="note" maxLength={300} className={inputStyle + " resize-y"} rows={2} disabled={pending} /></label>
          <FormActions label="บันทึกผู้จำหน่าย" pending={pending} onClose={close} />
        </form>}
        {(modal.kind === "post" || modal.kind === "cancel") && <>
          <div className="mb-4 flex items-start gap-3 rounded-[10px] border border-border-warm bg-canvas p-3.5">
            {modal.kind === "post" ? (
              <PackageCheck size={18} aria-hidden className="mt-0.5 shrink-0 text-success" />
            ) : (
              <TriangleAlert size={18} aria-hidden className="mt-0.5 shrink-0 text-danger" />
            )}
            <div className="min-w-0 space-y-1 text-sm">
              <p className="font-semibold wrap-anywhere">{modal.receipt.receiptNo}</p>
              <p className="text-muted">{modal.kind === "post"
                ? "ยืนยันแล้ว ระบบจะเพิ่มสินค้าเข้าสต็อกและล็อกเอกสาร"
                : "ยกเลิกเอกสารฉบับร่าง โดยยอดสต็อกคงเดิม"}</p>
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t border-border-warm pt-4">
            <button type="button" data-initial-focus className={secondaryButton} onClick={close} disabled={pending}>กลับ</button>
            <button type="button" className={modal.kind === "cancel" ? dangerButton : primaryButton} disabled={pending} onClick={() => execute(async () => {
              const result = await (modal.kind === "post" ? postStockReceiptAction : cancelStockReceiptAction)(modal.receipt.id);
              if (!result.ok) { setError(result.message); return null; }
              return (modal.kind === "post" ? "รับเข้าสต็อก " : "ยกเลิก ") + result.data.receiptNo + " แล้ว";
            })}>{pending ? "กำลังบันทึก…" : modal.kind === "post" ? "ยืนยันรับเข้า" : "ยืนยันยกเลิก"}</button>
          </div>
        </>}
      </ReceivingDialog>}
    </div>
  );
}

function FormActions({ label, pending, onClose }: { label: string; pending: boolean; onClose: () => void }) {
  return (
    <div className="flex flex-wrap justify-end gap-2 border-t border-border-warm pt-4">
      <button type="button" className={secondaryButton} disabled={pending} onClick={onClose}>ยกเลิก</button>
      <button type="submit" className={primaryButton} disabled={pending}>{pending ? "กำลังบันทึก…" : label}</button>
    </div>
  );
}

function ReceiptDraftForm({ products, suppliers, initialProduct, pending, onClose, onError, onSubmit }: {
  products: ReceivingClientProps["products"]; suppliers: SupplierDTO[]; initialProduct?: string; pending: boolean;
  onClose: () => void;
  onError: (message: string) => void;
  onSubmit: (input: Parameters<typeof createStockReceiptDraftAction>[0]) => void;
}) {
  const nextKey = useRef(1);
  const lastSubmission = useRef<{ body: string; id: string } | null>(null);
  const [lines, setLines] = useState<DraftLine[]>([{ key: 1, productId: initialProduct ?? "", qty: "1", cost: "" }]);
  function update(key: number, field: "productId" | "qty" | "cost", value: string) {
    setLines(previous => previous.map(line => line.key === key ? { ...line, [field]: value } : line));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const receiptNo = String(fields.get("receiptNo") ?? "").trim();
    const supplierId = String(fields.get("supplierId") ?? "");
    const note = String(fields.get("note") ?? "").trim();
    if (!receiptNo) { onError("กรุณาระบุเลขที่เอกสาร"); return; }
    const items = [];
    for (const line of lines) {
      const qty = Number(line.qty);
      const cost = line.cost.trim();
      const totalCostMinor = cost ? parseBahtToMinor(cost, MAX_STOCK_RECEIPT_LINE_TOTAL_MINOR) : undefined;
      if (!products.some(product => product.id === line.productId)) { onError("กรุณาเลือกสินค้าในทุกรายการ"); return; }
      if (!Number.isSafeInteger(qty) || qty < 1 || qty > MAX_STOCK_RECEIPT_QTY) { onError("จำนวนต้องเป็นเลขจำนวนเต็มระหว่าง 1 ถึง 1,000,000"); return; }
      if (totalCostMinor === null) { onError("กรุณาระบุต้นทุนเป็นเงินบาท เช่น 45.50"); return; }
      items.push({ productId: line.productId, qty, ...(totalCostMinor !== undefined ? { totalCostMinor } : {}) });
    }
    const payload = { receiptNo, ...(supplierId ? { supplierId } : {}), ...(note ? { note } : {}), items };
    const body = JSON.stringify(payload);
    if (lastSubmission.current?.body !== body) lastSubmission.current = { body, id: crypto.randomUUID() };
    onSubmit({ ...payload, requestId: lastSubmission.current.id });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="rounded-[10px] bg-canvas px-3 py-2.5 text-xs text-muted">
        ระบุต้นทุนรวมของสินค้าแต่ละรายการตามเอกสารซื้อ สต็อกจะเพิ่มเมื่อยืนยันรับเข้า
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelStyle}>เลขที่เอกสาร
          <input name="receiptNo" data-initial-focus placeholder="RCV-2026-001" required maxLength={64} disabled={pending} className={inputStyle} />
        </label>
        <label className={labelStyle}>ผู้จำหน่าย
          <select name="supplierId" disabled={pending} className={inputStyle}>
            <option value="">ไม่ระบุ</option>
            {suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
          </select>
        </label>
      </div>
      <label className={labelStyle}>หมายเหตุ
        <textarea name="note" maxLength={300} rows={2} disabled={pending} className={inputStyle + " resize-y"} />
      </label>
      <div className="space-y-3 border-t border-border-warm pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">รายการสินค้า</h3>
          <button type="button" className={secondaryButton} disabled={pending || lines.length >= 100} onClick={() => {
            const key = ++nextKey.current;
            setLines(previous => [...previous, { key, productId: "", qty: "1", cost: "" }]);
          }}>
            <Plus size={15} aria-hidden /> เพิ่มรายการ
          </button>
        </div>
        {lines.map((line, index) => (
          <fieldset key={line.key}
            className="relative grid min-w-0 grid-cols-2 gap-3 rounded-xl border border-border-warm bg-[#FAF8F6] p-3 sm:grid-cols-[minmax(0,1fr)_6rem_8rem]"
            disabled={pending}>
            <legend className="px-1 text-xs font-semibold text-muted">รายการ {index + 1}</legend>
            <button type="button" className={iconButton + " absolute top-0 right-2 hover:bg-danger-bg hover:text-danger"}
              aria-label={"ลบรายการ " + (index + 1)} disabled={lines.length === 1}
              onClick={() => setLines(previous => previous.filter(item => item.key !== line.key))}>
              <Trash2 size={15} aria-hidden />
            </button>
            <label className={labelStyle + " mt-5 max-sm:col-span-2"}>สินค้า
              <select aria-label={"สินค้า รายการ " + (index + 1)} required value={line.productId} className={inputStyle + " truncate"}
                onChange={event => update(line.key, "productId", event.target.value)}>
                <option value="">เลือกสินค้า</option>
                {products.map(product => (
                  <option key={product.id} value={product.id}>
                    {product.name} · {product.sku} (คงเหลือจริง {product.stockQty} · จอง {product.reservedQty} · พร้อมขาย {product.availableQty})
                  </option>
                ))}
              </select>
            </label>
            <label className={labelStyle + " sm:mt-5"}>จำนวน
              <input aria-label={"จำนวน รายการ " + (index + 1)} type="number" min={1} max={MAX_STOCK_RECEIPT_QTY} step={1} required value={line.qty}
                className={inputStyle + " tabular-nums"} onChange={event => update(line.key, "qty", event.target.value)} />
            </label>
            <label className={labelStyle + " sm:mt-5"}>ต้นทุนรวม (บาท)
              <input aria-label={"ต้นทุนรวม รายการ " + (index + 1)} inputMode="decimal" value={line.cost} placeholder="ไม่ระบุ"
                className={inputStyle + " tabular-nums"} onChange={event => update(line.key, "cost", event.target.value)} />
            </label>
          </fieldset>
        ))}
      </div>
      <FormActions label="บันทึกฉบับร่าง" pending={pending} onClose={onClose} />
    </form>
  );
}
