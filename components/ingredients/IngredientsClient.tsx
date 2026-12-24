"use client";

import Link from "next/link";
import { PackageOpen, Plus } from "lucide-react";
import { useRef, useState, useTransition, type FormEvent } from "react";
import ReceivingDialog from "@/components/receiving/ReceivingDialog";
import ReceivingTable, { actionCell, ReceivingCell, rowStyle } from "@/components/receiving/ReceivingTable";
import { dangerButton, inputStyle, labelStyle, pageStyle, panelStyle, primaryButton, secondaryButton, titleStyle } from "@/components/ui/styles";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb } from "@/lib/currency";
import type { ActionResult } from "@/lib/server/errors";
import {
  cancelIngredientReceiptAction,
  createIngredientAction,
  createIngredientReceiptDraftAction,
  postIngredientReceiptAction,
  reconcileIngredientAction,
  setIngredientActiveAction,
} from "@/modules/ingredients/actions";
import { ingredientUnitLabels, type CreateIngredientInput } from "@/modules/ingredients/schema";
import type { IngredientDTO, IngredientReceiptDTO, IngredientReconciliation } from "@/modules/ingredients/service";
import IngredientReceiptForm, { type IngredientSupplier } from "./IngredientReceiptForm";

const dateFormatter = new Intl.DateTimeFormat(DEFAULT_LOCALE, { dateStyle: "medium", timeStyle: "short", timeZone: DEFAULT_TIMEZONE });
const integerFormatter = new Intl.NumberFormat(DEFAULT_LOCALE);
const statusText = { DRAFT: "ฉบับร่าง", RECEIVED: "รับเข้าแล้ว", CANCELLED: "ยกเลิกแล้ว" };

type Dialog =
  | { kind: "ingredient" }
  | { kind: "draft" }
  | { kind: "post"; receipt: IngredientReceiptDTO }
  | { kind: "cancel"; receipt: IngredientReceiptDTO }
  | { kind: "reconcile"; ingredientName: string };

function formatIngredientValue(value: string) {
  const satang = BigInt(value);
  const minorPerBaht = BigInt(100);
  return `฿${integerFormatter.format(satang / minorPerBaht)}.${String(satang % minorPerBaht).padStart(2, "0")}`;
}

export default function IngredientsClient({
  ingredients, receipts, suppliers, receiptsPage, hasNextPage,
}: {
  ingredients: IngredientDTO[];
  receipts: IngredientReceiptDTO[];
  suppliers: IngredientSupplier[];
  receiptsPage: number;
  hasNextPage: boolean;
}) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [search, setSearch] = useState("");
  const [reconciliation, setReconciliation] = useState<IngredientReconciliation | null>(null);
  const [pending, startTransition] = useTransition();
  const inFlight = useRef(false);
  const postRequests = useRef(new Map<string, string>());
  const activeIngredients = ingredients.filter((ingredient) => ingredient.active);
  const ingredientById = new Map(ingredients.map((ingredient) => [ingredient.id, ingredient]));
  const supplierById = new Map(suppliers.map((supplier) => [supplier.id, supplier.name]));
  const query = search.trim().toLowerCase();
  const filtered = ingredients.filter((ingredient) =>
    ingredient.code.toLowerCase().includes(query) || ingredient.name.toLowerCase().includes(query),
  );

  function open(next: Dialog) {
    setError("");
    setFeedback("");
    setReconciliation(null);
    setDialog(next);
  }

  function run<T>(operation: () => Promise<ActionResult<T>>, success: (result: T) => void) {
    if (inFlight.current) return;
    inFlight.current = true;
    setError("");
    setFeedback("");
    startTransition(async () => {
      try {
        const result = await operation();
        if (result.ok) success(result.data);
        else setError(result.message);
      } catch {
        setError("ดำเนินการไม่สำเร็จ ลองอีกครั้ง");
      } finally {
        inFlight.current = false;
      }
    });
  }

  function done(message: string) {
    setDialog(null);
    setFeedback(message);
  }

  function submitIngredient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const input: CreateIngredientInput = {
      code: String(data.get("code") ?? ""),
      name: String(data.get("name") ?? ""),
      baseUnit: data.get("baseUnit") as CreateIngredientInput["baseUnit"],
      lowStockThreshold: String(data.get("threshold") ?? ""),
    };
    run(() => createIngredientAction(input), () => done("เพิ่มวัตถุดิบแล้ว"));
  }

  function post(receiptId: string) {
    const requestId = postRequests.current.get(receiptId) ?? crypto.randomUUID();
    postRequests.current.set(receiptId, requestId);
    run(() => postIngredientReceiptAction({ receiptId, requestId }), () => {
      postRequests.current.delete(receiptId);
      done("รับวัตถุดิบและบันทึกมูลค่าเข้าสต็อกแล้ว");
    });
  }

  return (
    <div className={pageStyle}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className={titleStyle}>วัตถุดิบ</h1>
        <div className="flex flex-wrap gap-2">
          <button className={secondaryButton} type="button" disabled={pending} onClick={() => open({ kind: "ingredient" })}>
            <Plus size={16} aria-hidden /> เพิ่มวัตถุดิบ
          </button>
          <button className={primaryButton} type="button" disabled={pending || !activeIngredients.length} onClick={() => open({ kind: "draft" })}>
            สร้างเอกสารรับวัตถุดิบ
          </button>
        </div>
      </header>

      {feedback && <p role="status" className="rounded-xl bg-success-bg p-3 text-sm text-success">{feedback}</p>}
      {error && !dialog && <p role="alert" className="rounded-xl bg-danger-bg p-3 text-sm text-danger">{error}</p>}

      <section aria-labelledby="ingredient-stock" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="ingredient-stock" className="text-lg font-semibold">วัตถุดิบคงเหลือ</h2>
          <label className={labelStyle}>ค้นหาวัตถุดิบ
            <input type="search" className={inputStyle} placeholder="รหัสหรือชื่อ" value={search}
              onChange={(event) => setSearch(event.target.value)} />
          </label>
        </div>
        <ReceivingTable label="วัตถุดิบคงเหลือ" columns={["วัตถุดิบ", "คงเหลือ", "มูลค่าคงเหลือ", "สถานะ", "จัดการ"]}
          count={filtered.length} total={ingredients.length} filtered={Boolean(query)} empty="ยังไม่มีวัตถุดิบ" Icon={PackageOpen}>
          {filtered.map((ingredient) => (
            <tr key={ingredient.id} role="row" className={rowStyle}>
              <ReceivingCell label="วัตถุดิบ">
                <strong className="block">{ingredient.name}</strong>
                <span className="text-xs text-muted">{ingredient.code}</span>
              </ReceivingCell>
              <ReceivingCell label="คงเหลือ" className="tabular-nums">
                {ingredient.quantity} {ingredientUnitLabels[ingredient.baseUnit]}
                <span className="block text-xs text-muted">แจ้งเตือนที่ {ingredient.lowStockThreshold}</span>
              </ReceivingCell>
              <ReceivingCell label="มูลค่าคงเหลือ" className="tabular-nums">
                {formatIngredientValue(ingredient.totalValueMinor)}
              </ReceivingCell>
              <ReceivingCell label="สถานะ">
                {ingredient.active ? (ingredient.lowStock ? <span className="text-warning">ใกล้หมด</span> : "ใช้งาน") : "หยุดใช้งาน"}
              </ReceivingCell>
              <ReceivingCell className={actionCell}>
                <div className="flex flex-wrap gap-2 md:justify-end">
                  <button type="button" disabled={pending} className={secondaryButton} onClick={() => {
                    open({ kind: "reconcile", ingredientName: ingredient.name });
                    run(() => reconcileIngredientAction({ ingredientId: ingredient.id }), setReconciliation);
                  }}>ตรวจล็อตและยอด</button>
                  <button type="button" disabled={pending} className={secondaryButton} onClick={() => run(
                    () => setIngredientActiveAction({ id: ingredient.id, active: !ingredient.active }),
                    () => done(ingredient.active ? "หยุดใช้งานวัตถุดิบแล้ว" : "เปิดใช้งานวัตถุดิบแล้ว"),
                  )}>{ingredient.active ? "หยุดใช้งาน" : "เปิดใช้งาน"}</button>
                </div>
              </ReceivingCell>
            </tr>
          ))}
        </ReceivingTable>
      </section>

      <section aria-labelledby="ingredient-receipts" className="space-y-3">
        <h2 id="ingredient-receipts" className="text-lg font-semibold">เอกสารรับวัตถุดิบ</h2>
        {!receipts.length && <p className={`${panelStyle} p-4 text-sm text-muted`}>ไม่มีเอกสารในหน้านี้</p>}
        <ul className="space-y-3">
          {receipts.map((receipt) => (
            <li key={receipt.id} className={`${panelStyle} space-y-3 p-4 text-sm`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold">{receipt.opening ? "ยอดเปิด" : supplierById.get(receipt.supplierId ?? "") ?? "รับจากผู้จำหน่าย"}</h3>
                  <time className="text-xs text-muted" dateTime={receipt.createdAt}>{dateFormatter.format(new Date(receipt.createdAt))}</time>
                </div>
                <span className={receipt.status === "RECEIVED" ? "text-success" : "text-muted"}>{statusText[receipt.status]}</span>
              </div>
              <details>
                <summary className="min-h-8 cursor-pointer font-medium">รายละเอียด {receipt.items.length} รายการ</summary>
                <ul className="space-y-2">
                  {receipt.items.map((item) => {
                    const ingredient = ingredientById.get(item.ingredientId);
                    return <li key={item.id} className="wrap-anywhere rounded-lg bg-canvas px-3 py-2">
                      <strong>{ingredient?.name ?? item.ingredientId}</strong>
                      <span className="ml-2 tabular-nums">{item.quantity} {ingredient && ingredientUnitLabels[ingredient.baseUnit]} · {formatThb(item.totalCostMinor)}</span>
                      <div className="text-xs text-muted">
                        {[item.lotId && `ล็อตภายใน ${item.lotId}`, item.supplierLot && `ล็อตผู้จำหน่าย ${item.supplierLot}`,
                          item.expiresAt && `หมดอายุ ${item.expiresAt}`].filter(Boolean).join(" · ")}
                      </div>
                    </li>;
                  })}
                </ul>
              </details>
              {receipt.status === "DRAFT" && <div className="flex flex-wrap gap-2">
                <button type="button" disabled={pending} className={primaryButton} onClick={() => open({ kind: "post", receipt })}>รับเข้าสต็อก</button>
                <button type="button" disabled={pending} className={secondaryButton} onClick={() => open({ kind: "cancel", receipt })}>ยกเลิกฉบับร่าง</button>
              </div>}
            </li>
          ))}
        </ul>
        {(receiptsPage > 1 || hasNextPage) && <nav aria-label="หน้าเอกสารรับวัตถุดิบ" className="flex items-center gap-2">
          {receiptsPage > 1 && <Link href={`/ingredients?receiptsPage=${receiptsPage - 1}`} className={secondaryButton}>ก่อนหน้า</Link>}
          <span className="text-sm text-muted">หน้า {receiptsPage}</span>
          {hasNextPage && <Link href={`/ingredients?receiptsPage=${receiptsPage + 1}`} className={secondaryButton}>ถัดไป</Link>}
        </nav>}
      </section>

      {dialog && <ReceivingDialog
        title={dialog.kind === "ingredient" ? "เพิ่มวัตถุดิบ" : dialog.kind === "draft" ? "สร้างเอกสารรับวัตถุดิบ"
          : dialog.kind === "post" ? "ยืนยันรับวัตถุดิบ" : dialog.kind === "cancel" ? "ยืนยันยกเลิกฉบับร่าง"
            : `ล็อตและยอดคงเหลือ · ${dialog.ingredientName}`}
        error={error}
        pending={pending}
        wide={dialog.kind === "draft" || dialog.kind === "reconcile"}
        onClose={() => setDialog(null)}>
        {dialog.kind === "ingredient" && <form onSubmit={submitIngredient} className="space-y-4">
          <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2">
            <label className={labelStyle}>รหัสวัตถุดิบ
              <input className={inputStyle} name="code" required maxLength={48} data-initial-focus />
            </label>
            <label className={labelStyle}>ชื่อวัตถุดิบ
              <input className={inputStyle} name="name" required maxLength={120} />
            </label>
            <label className={labelStyle}>หน่วยพื้นฐาน
              <select className={inputStyle} name="baseUnit" aria-describedby="ingredient-unit-help">
                {Object.entries(ingredientUnitLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className={labelStyle}>แจ้งเตือนเมื่อเหลือไม่เกิน
              <input className={inputStyle} name="threshold" inputMode="decimal" defaultValue="0" required maxLength={32} />
            </label>
          </fieldset>
          <p id="ingredient-unit-help" className="text-sm text-muted">หน่วยพื้นฐานจะคงเดิมหลังสร้างเพื่อให้ยอดสต็อกและสูตรใช้หน่วยเดียวกัน</p>
          <button disabled={pending} className={primaryButton} type="submit">{pending ? "กำลังบันทึก…" : "บันทึกวัตถุดิบ"}</button>
        </form>}
        {dialog.kind === "draft" && <IngredientReceiptForm ingredients={activeIngredients} suppliers={suppliers} pending={pending}
          onSubmit={(input) => run(() => createIngredientReceiptDraftAction(input), () => done("บันทึกฉบับร่างแล้ว"))} />}
        {(dialog.kind === "post" || dialog.kind === "cancel") && <div className="space-y-4">
          <p className="text-sm">
            {dialog.kind === "post"
              ? `รับเข้า ${dialog.receipt.items.length} รายการ ระบบจะบันทึกยอด มูลค่า และล็อตภายในของแต่ละรายการ`
              : "ยกเลิกเอกสารนี้โดยไม่เปลี่ยนสต็อก"}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={secondaryButton} data-initial-focus disabled={pending} onClick={() => setDialog(null)}>กลับ</button>
            {dialog.kind === "post"
              ? <button type="button" className={primaryButton} disabled={pending} onClick={() => post(dialog.receipt.id)}>
                {pending ? "กำลังรับเข้า…" : "ยืนยันรับเข้า"}
              </button>
              : <button type="button" className={dangerButton} disabled={pending} onClick={() => run(
                () => cancelIngredientReceiptAction({ receiptId: dialog.receipt.id }),
                () => done("ยกเลิกฉบับร่างแล้ว"),
              )}>{pending ? "กำลังยกเลิก…" : "ยืนยันยกเลิก"}</button>}
          </div>
        </div>}
        {dialog.kind === "reconcile" && (reconciliation ? <ReconciliationDetails result={reconciliation} />
          : pending && <p role="status" className="text-sm text-muted">กำลังตรวจสอบ…</p>)}
      </ReceivingDialog>}
    </div>
  );
}

function ReconciliationDetails({ result }: { result: IngredientReconciliation }) {
  const unit = ingredientUnitLabels[result.ingredient.baseUnit];
  return <div className="space-y-3 text-sm">
    <p role="status" className={result.reconciled ? "text-success" : "text-danger"}>
      {result.reconciled ? "ยอดคงเหลือ ล็อต และรายการเคลื่อนไหวตรงกัน" : "พบยอดต่างระหว่างสต็อก ล็อต หรือรายการเคลื่อนไหว"}
    </p>
    <p>ยอดคงเหลือ {result.ingredient.quantity} {unit} · {formatIngredientValue(result.ingredient.totalValueMinor)}</p>
    {!result.lots.length && <p className="text-muted">ยังไม่มีล็อต</p>}
    <ul className="space-y-2">
      {result.lots.map((lot) => <li key={lot.lotId} className="wrap-anywhere rounded-xl border border-border-warm p-3">
        <p className="font-medium">ล็อตภายใน {lot.lotId}</p>
        <p>คงเหลือ {lot.quantity} {unit} · {formatThb(lot.totalValueMinor)}</p>
        {lot.supplierLot && <p className="text-muted">ล็อตผู้จำหน่าย {lot.supplierLot}</p>}
        {lot.expiresAt && <p className="text-muted">หมดอายุ {lot.expiresAt}</p>}
        {!lot.reconciled && <p className="text-danger">ยอดของล็อตไม่ตรงกับรายการเคลื่อนไหว</p>}
      </li>)}
    </ul>
  </div>;
}
