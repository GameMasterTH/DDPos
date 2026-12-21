"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, ClipboardList, PackagePlus, Plus, Search, Truck, TriangleAlert, X } from "lucide-react";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb, parseBahtToMinor } from "@/lib/currency";
import {
  cancelStockReceiptAction,
  createStockReceiptDraftAction,
  createSupplierAction,
  postStockReceiptAction,
  setSupplierActiveAction,
} from "@/modules/suppliers/actions";
import type { LowStockProductDTO, StockReceiptDTO, SupplierDTO } from "@/modules/suppliers/service";

interface ReceivingClientProps {
  suppliers: SupplierDTO[];
  receipts: StockReceiptDTO[];
  lowStockProducts: LowStockProductDTO[];
  products: { id: string; sku: string; name: string; stockQty: number; isBundle?: boolean }[];
}

interface DraftLine {
  key: number;
  productId: string;
  qty: string;
  cost: string;
}

const tabs = [
  { id: "receipts", label: "เอกสารรับสินค้า", Icon: ClipboardList },
  { id: "suppliers", label: "ผู้จำหน่าย", Icon: Truck },
  { id: "low-stock", label: "สินค้าใกล้หมด", Icon: TriangleAlert },
] as const;
type Tab = typeof tabs[number]["id"];
const receiptStatus = {
  DRAFT: { label: "ฉบับร่าง", color: "bg-[#FFF1DF] text-[#99500F]" },
  RECEIVED: { label: "รับเข้าแล้ว", color: "bg-[#E1EDDE] text-[#28632D]" },
  CANCELLED: { label: "ยกเลิกแล้ว", color: "bg-[#F1ECE7] text-[#5F554F]" },
};

const control = "h-10 w-full min-w-0 rounded-[10px] border border-[#E5DFD9] bg-white px-3 text-sm text-[#30241F] focus-visible:outline-2 focus-visible:outline-[#793E25] disabled:opacity-50";
const button = "inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-[10px] px-3.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#793E25] disabled:cursor-not-allowed disabled:opacity-50";
const primary = button + " bg-[#793E25] text-white hover:bg-[#65321E]";
const secondary = button + " border border-[#E5DFD9] bg-white text-[#30241F] hover:bg-[#F8F6F3]";
const rowClass = "hover:bg-[#FAF8F6] [&>td]:border-b [&>td]:border-[#EFEAE5] [&>td]:px-4 [&>td]:py-3";
const fieldClass = "flex min-w-0 flex-col gap-1.5 text-sm font-medium";

function dateLabel(value: string) {
  return new Date(value).toLocaleString(DEFAULT_LOCALE, { timeZone: DEFAULT_TIMEZONE });
}

function matches(query: string, ...values: string[]) {
  return values.some(value => value.normalize("NFC").toLowerCase().includes(query));
}

function ReceivingTable({ label, columns, count, total, children }: {
  label: string; columns: string[]; count: number; total: number; children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-[#E5DFD9] bg-white">
      <div role="region" aria-label={label} tabIndex={0}
        className="scrollbar-subtle min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#793E25]">
        <table className="w-full min-w-[650px] border-separate border-spacing-0 text-left text-sm">
          <thead className="sticky top-0 z-10 bg-[#F5F1ED] text-[#5F554F]">
            <tr>{columns.map(column => <th key={column} scope="col" className="border-b border-[#E5DFD9] px-4 py-3 text-xs font-semibold whitespace-nowrap">{column}</th>)}</tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
        {count === 0 && <p role="status" className="p-10 text-center text-sm text-[#71665F]">
          {total ? "ไม่พบรายการที่ตรงกับการค้นหาหรือตัวกรอง" : "ยังไม่มีรายการ"}
        </p>}
      </div>
      <footer className="border-t border-[#E5DFD9] bg-[#FAF8F6] px-4 py-3 text-xs text-[#5F554F]">
        แสดง {count} จาก {total} รายการ
      </footer>
    </div>
  );
}

function ReceivingDialog({ title, pending, onClose, children }: {
  title: string; pending: boolean; onClose: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="receiving-dialog-title"
      onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-[680px] overflow-y-auto rounded-[16px] border border-[#E5DFD9] bg-white p-5 text-[#30241F] shadow-xl backdrop:bg-[#30241F]/45 sm:p-6">
      <header className="mb-4 flex items-center justify-between gap-3">
        <h2 id="receiving-dialog-title" className="text-xl font-bold">{title}</h2>
        <button type="button" aria-label="ปิดหน้าต่าง" disabled={pending} onClick={onClose} className={secondary}><X size={16} aria-hidden /></button>
      </header>
      {children}
    </dialog>
  );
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
      else document.querySelector<HTMLElement>("#receiving-tab-" + tab)?.focus();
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
    <div className="mx-auto flex h-[calc(100dvh-4rem)] min-h-0 w-full max-w-[1600px] min-w-0 flex-col gap-4 overflow-hidden px-4 py-5 text-[#30241F] sm:px-6 lg:h-full lg:px-8">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-bold tracking-tight">รับสินค้าเข้า</h1>
        {tab === "suppliers" ? (
          <button type="button" className={primary} disabled={pending} onClick={event => open({ kind: "supplier" }, event.currentTarget)}>
            <Plus size={17} aria-hidden /> เพิ่มผู้จำหน่าย
          </button>
        ) : (
          <button type="button" className={primary} disabled={pending || !eligibleProducts.length} onClick={event => open({ kind: "draft" }, event.currentTarget)}>
            <Plus size={17} aria-hidden /> สร้างเอกสารรับสินค้า
          </button>
        )}
      </header>
      <div role="tablist" aria-label="จัดการการรับสินค้า" className="scrollbar-subtle inline-flex max-w-full shrink-0 gap-1 self-start overflow-x-auto rounded-[12px] border border-[#E5DFD9] bg-[#F1ECE7] p-1">
        {tabs.map(({ id, label, Icon }, index) => (
          <button key={id} type="button" role="tab" id={"receiving-tab-" + id} aria-controls={"receiving-panel-" + id}
            aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} onKeyDown={event => handleTabKey(event, index)}
            className="inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[9px] border border-transparent px-3 py-2 text-sm text-[#5F554F] hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-[#793E25] aria-selected:border-[#E5DFD9] aria-selected:bg-white aria-selected:font-semibold aria-selected:text-[#793E25]">
            <Icon size={16} aria-hidden /> {label}
          </button>
        ))}
      </div>
      {feedback && <p role="status" className="rounded-[10px] border border-[#C8DECB] bg-[#E1EDDE] px-4 py-2.5 text-sm text-[#28632D]">{feedback}</p>}
      {error && !modal && <p role="alert" className="rounded-[10px] bg-[#FBE8E8] px-4 py-2.5 text-sm text-[#A32F35]">{error}</p>}
      <section role="tabpanel" id={"receiving-panel-" + tab} aria-labelledby={"receiving-tab-" + tab} className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="relative w-full sm:max-w-[380px]">
            <Search className="pointer-events-none absolute top-3 left-3 text-[#71665F]" size={16} aria-hidden />
            <input aria-label={"ค้นหา" + tabs.find(item => item.id === tab)?.label} placeholder="ค้นหา" value={searches[tab]}
              onChange={event => setSearches({ ...searches, [tab]: event.target.value })}
              className={control + " pl-9 pr-9"} />
            {searches[tab] && <button type="button" aria-label="ล้างคำค้นหา" className="absolute top-1.5 right-2 cursor-pointer rounded-md p-1.5 hover:bg-[#F1ECE7]"
              onClick={() => setSearches({ ...searches, [tab]: "" })}><X size={15} aria-hidden /></button>}
          </div>
          {tab === "receipts" && (
            <select aria-label="กรองสถานะเอกสาร" value={status}
              onChange={event => setStatus(event.target.value as typeof status)} className={control + " w-auto"}>
              <option value="all">สถานะ: ทั้งหมด</option>
              {Object.entries(receiptStatus).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
            </select>
          )}
          {tab === "suppliers" && (
            <button type="button" aria-pressed={showInactive} onClick={() => setShowInactive(!showInactive)} className={secondary + " aria-pressed:border-[#793E25] aria-pressed:text-[#793E25]"}>
              <Archive size={16} aria-hidden /> {showInactive ? "ซ่อนผู้จำหน่ายที่ปิดใช้งาน" : "แสดงผู้จำหน่ายที่ปิดใช้งาน"}
            </button>
          )}
          {tab === "low-stock" && <p className="text-xs text-[#5F554F]">เทียบกับเกณฑ์ใกล้หมดของสินค้าแต่ละรายการ</p>}
        </div>
        {tab === "receipts" && (
          <ReceivingTable label="ตารางเอกสารรับสินค้า" columns={["เลขที่เอกสาร", "ผู้จำหน่าย", "สถานะ", "รายการสินค้า", "วันที่", "การดำเนินการ"]} count={shownReceipts.length} total={receipts.length}>
            {shownReceipts.map(receipt => {
              const badge = receiptStatus[receipt.status];
              return <tr key={receipt.id} className={rowClass}>
                <td className="font-semibold wrap-anywhere">{receipt.receiptNo}{receipt.note && <p className="text-xs font-normal text-[#71665F]">{receipt.note}</p>}</td>
                <td>{receipt.supplierNameSnapshot || "—"}</td>
                <td><span className={"inline-flex rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap " + badge.color}>{badge.label}</span></td>
                <td><ul className="space-y-1">{receipt.items.map(item =>
                  <li key={item.id}>{item.nameSnapshot} <span className="text-xs text-[#71665F]">({item.skuSnapshot})</span> × {item.qty}
                    {item.unitCostMinor !== null && <span className="text-xs text-[#71665F]"> @ {formatThb(item.unitCostMinor)}</span>}</li>
                )}</ul></td>
                <td className="text-xs whitespace-nowrap text-[#5F554F]">
                  <div>สร้าง {dateLabel(receipt.createdAt)}</div>
                  {receipt.postedAt && <div>รับเข้า {dateLabel(receipt.postedAt)}</div>}
                  {receipt.cancelledAt && <div>ยกเลิก {dateLabel(receipt.cancelledAt)}</div>}
                </td>
                <td>{receipt.status === "DRAFT" ? (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={secondary} disabled={pending} onClick={event => open({ kind: "post", receipt }, event.currentTarget)}>รับเข้าสต็อก</button>
                    <button type="button" className={secondary + " text-[#A32F35]"} disabled={pending} onClick={event => open({ kind: "cancel", receipt }, event.currentTarget)}>ยกเลิกฉบับร่าง</button>
                  </div>
                ) : <span className="text-xs whitespace-nowrap text-[#71665F]">อ่านอย่างเดียว</span>}</td>
              </tr>;
            })}
          </ReceivingTable>
        )}
        {tab === "suppliers" && (
          <ReceivingTable label="ตารางผู้จำหน่าย" columns={["ชื่อ", "ผู้ติดต่อ", "โทรศัพท์", "หมายเหตุ", "สถานะ", "การดำเนินการ"]} count={shownSuppliers.length} total={suppliers.length}>
            {shownSuppliers.map(supplier => <tr key={supplier.id} className={rowClass}>
              <td className="font-semibold">{supplier.name}</td><td>{supplier.contactName || "—"}</td>
              <td>{supplier.phone || "—"}</td><td className="wrap-anywhere">{supplier.note || "—"}</td>
              <td><span className={"rounded-full px-2.5 py-1 text-xs whitespace-nowrap " + (supplier.active ? "bg-[#E1EDDE] text-[#28632D]" : "bg-[#F1ECE7] text-[#5F554F]")}>{supplier.active ? "ใช้งานอยู่" : "ปิดใช้งาน"}</span></td>
              <td><button type="button" className={secondary} disabled={pending} onClick={() => execute(async () => {
                const result = await setSupplierActiveAction({ id: supplier.id, active: !supplier.active });
                if (!result.ok) { setError(result.message); return null; }
                return (result.data.active ? "เปิดใช้งาน " : "ปิดใช้งาน ") + result.data.name + " แล้ว";
              }, false)}>{supplier.active ? <Archive size={15} aria-hidden /> : <ArchiveRestore size={15} aria-hidden />}{supplier.active ? "ปิดใช้งาน" : "เปิดใช้งาน"}</button></td>
            </tr>)}
          </ReceivingTable>
        )}
        {tab === "low-stock" && (
          <ReceivingTable label="ตารางสินค้าใกล้หมด" columns={["สินค้า", "SKU", "หมวดหมู่", "คงเหลือ", "เกณฑ์ใกล้หมด", "ราคาขาย", "การดำเนินการ"]} count={shownStock.length} total={reorderStock.length}>
            {shownStock.map(item => <tr key={item.id} className={rowClass}>
              <td className="font-semibold">{item.name}</td><td className="font-mono text-xs">{item.sku}</td><td>{item.category}</td>
              <td className="font-semibold tabular-nums text-[#99500F]">{item.stockQty} {item.unitName}</td><td className="tabular-nums">{item.lowStockThreshold} {item.unitName}</td><td className="tabular-nums">{formatThb(item.priceMinor)}</td>
              <td><button type="button" className={secondary} disabled={pending || !eligibleProducts.some(product => product.id === item.id)} onClick={event => open({ kind: "draft", productId: item.id }, event.currentTarget)}>
                <PackagePlus size={16} aria-hidden /> รับสินค้า
              </button></td>
            </tr>)}
          </ReceivingTable>
        )}
      </section>
      {modal && <ReceivingDialog title={modal.kind === "supplier" ? "เพิ่มผู้จำหน่าย" : modal.kind === "draft" ? "สร้างเอกสารรับสินค้า" : modal.kind === "post" ? "ยืนยันรับเข้าสต็อก" : "ยืนยันยกเลิกฉบับร่าง"}
        pending={pending} onClose={close}>
        {error && <p role="alert" className="mb-4 rounded-[10px] bg-[#FBE8E8] px-4 py-2.5 text-sm text-[#A32F35]">{error}</p>}
        {modal.kind === "draft" && <ReceiptDraftForm products={eligibleProducts} suppliers={activeSuppliers} initialProduct={modal.productId}
          pending={pending} onError={setError} onSubmit={input => execute(async () => {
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
          <label className={fieldClass}>ชื่อผู้จำหน่าย<input name="name" required maxLength={120} className={control} disabled={pending} /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={fieldClass}>ผู้ติดต่อ<input name="contact" maxLength={120} className={control} disabled={pending} /></label>
            <label className={fieldClass}>โทรศัพท์<input name="phone" type="tel" maxLength={40} className={control} disabled={pending} /></label>
          </div>
          <label className={fieldClass}>หมายเหตุ<textarea name="note" maxLength={300} className={control + " h-auto py-2"} rows={2} disabled={pending} /></label>
          <button type="submit" className={primary + " w-full"} disabled={pending}>{pending ? "กำลังบันทึก…" : "บันทึกผู้จำหน่าย"}</button>
        </form>}
        {(modal.kind === "post" || modal.kind === "cancel") && <>
          <p className="mb-4 text-sm text-[#5F554F]">{modal.kind === "post"
            ? "เอกสาร " + modal.receipt.receiptNo + " จะเพิ่มจำนวนสินค้าเข้าสต็อกและล็อกเอกสาร"
            : "เอกสาร " + modal.receipt.receiptNo + " จะถูกยกเลิกโดยยอดสต็อกคงเดิม"}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={secondary} onClick={close} disabled={pending}>กลับ</button>
            <button type="button" className={primary} disabled={pending} onClick={() => execute(async () => {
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

function ReceiptDraftForm({ products, suppliers, initialProduct, pending, onError, onSubmit }: {
  products: ReceivingClientProps["products"]; suppliers: SupplierDTO[]; initialProduct?: string; pending: boolean;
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
      const unitCostMinor = cost ? parseBahtToMinor(cost) : undefined;
      if (!products.some(product => product.id === line.productId)) { onError("กรุณาเลือกสินค้าในทุกรายการ"); return; }
      if (!Number.isSafeInteger(qty) || qty < 1 || qty > 1_000_000) { onError("จำนวนต้องเป็นเลขจำนวนเต็มระหว่าง 1 ถึง 1,000,000"); return; }
      if (unitCostMinor === null) { onError("กรุณาระบุต้นทุนเป็นเงินบาท เช่น 45.50"); return; }
      items.push({ productId: line.productId, qty, ...(unitCostMinor !== undefined ? { unitCostMinor } : {}) });
    }
    const payload = { receiptNo, ...(supplierId ? { supplierId } : {}), ...(note ? { note } : {}), items };
    const body = JSON.stringify(payload);
    if (lastSubmission.current?.body !== body) lastSubmission.current = { body, id: crypto.randomUUID() };
    onSubmit({ ...payload, requestId: lastSubmission.current.id });
  }

  return <form onSubmit={submit} className="space-y-4">
    <p className="text-sm text-[#5F554F]">ฉบับร่างจะเพิ่มสต็อกเมื่อยืนยันรับเข้า ต้นทุนที่บันทึกไม่เปลี่ยนราคาขาย</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className={fieldClass}>เลขที่เอกสาร<input name="receiptNo" placeholder="RCV-2026-001" required maxLength={64} disabled={pending} className={control} /></label>
      <label className={fieldClass}>ผู้จำหน่าย<select name="supplierId" disabled={pending} className={control}>
        <option value="">ไม่ระบุ</option>
        {suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
      </select></label>
    </div>
    <label className={fieldClass}>หมายเหตุ<textarea name="note" maxLength={300} rows={2} disabled={pending} className={control + " h-auto py-2"} /></label>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">รายการสินค้า</h3>
      <button type="button" className={secondary} disabled={pending || lines.length >= 100} onClick={() => {
        const key = ++nextKey.current;
        setLines(previous => [...previous, { key, productId: "", qty: "1", cost: "" }]);
      }}><Plus size={15} aria-hidden /> เพิ่มรายการ</button>
    </div>
    {lines.map((line, index) => <fieldset key={line.key} className="grid gap-2 rounded-[12px] border border-[#E5DFD9] bg-[#FAF8F6] p-3 sm:grid-cols-[minmax(0,1fr)_6rem_8rem_auto]" disabled={pending}>
      <legend className="px-1 text-xs text-[#5F554F]">รายการ {index + 1}</legend>
      <label className={fieldClass}>สินค้า<select aria-label={"สินค้า รายการ " + (index + 1)} required value={line.productId} className={control} onChange={event => update(line.key, "productId", event.target.value)}>
        <option value="">เลือกสินค้า</option>
        {products.map(product => <option key={product.id} value={product.id}>{product.name} · {product.sku} (คงเหลือ {product.stockQty})</option>)}
      </select></label>
      <label className={fieldClass}>จำนวน<input aria-label={"จำนวน รายการ " + (index + 1)} type="number" min={1} max={1_000_000} step={1} required value={line.qty} className={control} onChange={event => update(line.key, "qty", event.target.value)} /></label>
      <label className={fieldClass}>ต้นทุนต่อหน่วย<input aria-label={"ต้นทุนต่อหน่วย รายการ " + (index + 1)} inputMode="decimal" value={line.cost} placeholder="ไม่ระบุ" className={control} onChange={event => update(line.key, "cost", event.target.value)} /></label>
      <button type="button" className={secondary + " self-end"} aria-label={"ลบรายการ " + (index + 1)} disabled={lines.length === 1} onClick={() => setLines(previous => previous.filter(item => item.key !== line.key))}><X size={16} aria-hidden /></button>
    </fieldset>)}
    <button type="submit" className={primary + " w-full"} disabled={pending}>{pending ? "กำลังบันทึก…" : "บันทึกฉบับร่าง"}</button>
  </form>;
}
