import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { inputStyle, labelStyle, primaryButton, secondaryButton } from "@/components/ui/styles";
import { parseBahtToMinor } from "@/lib/currency";
import { ingredientUnitLabels, type DraftIngredientReceiptInput } from "@/modules/ingredients/schema";
import type { IngredientDTO } from "@/modules/ingredients/service";

export type IngredientSupplier = { id: string; name: string; active: boolean };

function newLine(key: number) {
  return { key, ingredientId: "", quantity: "", cost: "", supplierLot: "", expiresAt: "" };
}

export default function IngredientReceiptForm({
  ingredients,
  suppliers,
  pending,
  onSubmit,
}: {
  ingredients: IngredientDTO[];
  suppliers: IngredientSupplier[];
  pending: boolean;
  onSubmit: (input: DraftIngredientReceiptInput) => void;
}) {
  const [opening, setOpening] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const [lines, setLines] = useState([newLine(0)]);
  const [error, setError] = useState("");
  const nextKey = useRef(1);
  const request = useRef<{ body: string; id: string }>(null);

  function updateLine(key: number, input: Partial<Omit<ReturnType<typeof newLine>, "key">>) {
    setLines((previous) => previous.map((line) => line.key === key ? { ...line, ...input } : line));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError("");
    const items: DraftIngredientReceiptInput["items"] = [];
    for (const [index, line] of lines.entries()) {
      const totalCostMinor = parseBahtToMinor(line.cost);
      if (totalCostMinor === null) {
        setError(`กรอกต้นทุนรวมเป็นบาทให้ถูกต้องในรายการที่ ${index + 1}`);
        return;
      }
      items.push({
        ingredientId: line.ingredientId,
        quantity: line.quantity,
        totalCostMinor,
        supplierLot: line.supplierLot || null,
        expiresAt: line.expiresAt || null,
      });
    }

    const input = { opening, supplierId: opening ? null : supplierId || null, items };
    const body = JSON.stringify(input);
    if (request.current?.body !== body) request.current = { body, id: crypto.randomUUID() };
    onSubmit({ ...input, requestId: request.current.id });
  }

  const activeSuppliers = suppliers.filter((supplier) => supplier.active);
  const canSubmit = opening || activeSuppliers.length > 0;
  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={pending} className="space-y-4">
        <label className={labelStyle}>
          ประเภทเอกสาร
          <select className={inputStyle} data-initial-focus value={opening ? "opening" : "receipt"}
            onChange={(event) => setOpening(event.target.value === "opening")}>
            <option value="receipt">รับจากผู้จำหน่าย</option>
            <option value="opening">บันทึกยอดเปิด</option>
          </select>
        </label>
        {!opening && <label className={labelStyle}>
          ผู้จำหน่าย
          <select className={inputStyle} value={supplierId} required onChange={(event) => setSupplierId(event.target.value)}>
            <option value="">เลือกผู้จำหน่าย</option>
            {activeSuppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
          </select>
        </label>}
        {!canSubmit && <p className="text-sm text-muted">
          <Link className="font-semibold underline" href="/receiving">เพิ่มผู้จำหน่าย</Link> ก่อนสร้างเอกสารรับเข้า
        </p>}
        {opening && <p className="text-sm text-muted">ใช้ปริมาณที่วัดจริงและมูลค่าจริง บันทึกยอดเปิดก่อนวัตถุดิบมีรายการเคลื่อนไหว</p>}
        {lines.map((line, index) => {
          const ingredient = ingredients.find(({ id }) => id === line.ingredientId);
          const unitLabel = ingredient ? ` (${ingredientUnitLabels[ingredient.baseUnit]})` : "";
          return <fieldset key={line.key} className="grid min-w-0 gap-3 rounded-xl border border-border-warm p-3 sm:grid-cols-2">
            <legend className="px-1 text-sm font-semibold">รายการที่ {index + 1}</legend>
            <label className={`${labelStyle} sm:col-span-2`}>
              วัตถุดิบ
              <select className={inputStyle} required value={line.ingredientId}
                onChange={(event) => updateLine(line.key, { ingredientId: event.target.value })}>
                <option value="">เลือกวัตถุดิบ</option>
                {ingredients.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}
              </select>
            </label>
            <label className={labelStyle}>จำนวน{unitLabel}
              <input className={inputStyle} required maxLength={32} value={line.quantity}
                inputMode={ingredient?.baseUnit === "PCS" ? "numeric" : "decimal"}
                onChange={(event) => updateLine(line.key, { quantity: event.target.value })} />
            </label>
            <label className={labelStyle}>ต้นทุนรวมรายการ (บาท)
              <input className={inputStyle} required maxLength={16} value={line.cost} inputMode="decimal"
                onChange={(event) => updateLine(line.key, { cost: event.target.value })} />
            </label>
            <label className={labelStyle}>ล็อตผู้จำหน่ายตามฉลาก
              <input className={inputStyle} maxLength={120} value={line.supplierLot}
                onChange={(event) => updateLine(line.key, { supplierLot: event.target.value })} />
            </label>
            <label className={labelStyle}>วันหมดอายุตามฉลาก
              <input className={inputStyle} type="date" value={line.expiresAt}
                onChange={(event) => updateLine(line.key, { expiresAt: event.target.value })} />
            </label>
            {lines.length > 1 && <button type="button" className={`${secondaryButton} sm:justify-self-start`}
              onClick={() => setLines((previous) => previous.filter((item) => item.key !== line.key))}>ลบรายการ {index + 1}</button>}
          </fieldset>;
        })}
        <button type="button" className={secondaryButton} disabled={lines.length >= 100} onClick={() => {
          const key = nextKey.current++;
          setLines((previous) => [...previous, newLine(key)]);
        }}>เพิ่มรายการ</button>
      </fieldset>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button className={primaryButton} disabled={pending || !canSubmit} type="submit">
        {pending ? "กำลังบันทึก…" : "บันทึกฉบับร่าง"}
      </button>
    </form>
  );
}
