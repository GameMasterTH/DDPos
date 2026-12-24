"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { activateValuationAction } from "@/modules/costing/actions";

type Row = { id: string; sku: string; name: string; stockQty: number };

export default function OpeningValuation({ products }: { products: Row[] }) {
  const router = useRouter();
  const request = useRef("");
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  if (!products.length) return null;
  return <details className="mx-auto my-3 max-w-6xl rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-stone-900">
    <summary className="cursor-pointer font-semibold">ตรวจยอดเปิดต้นทุนสินค้า ({products.length} รายการ)</summary>
    <p className="my-3">ตรวจนับสินค้าจริงทุก SKU รวมสินค้าที่ปิดใช้งาน กรอกมูลค่ารวมเป็นบาท
      การยืนยันจะเริ่มเก็บต้นทุนขายทันทีและไม่เปลี่ยนบิลย้อนหลัง</p>
    <form onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const items = products.map(({ id }) => {
        const [baht, satang = ""] = String(form.get("value-" + id)).split(".");
        return { productId: id, quantity: Number(form.get("qty-" + id)),
          valueMinor: (baht + satang.padEnd(2, "0")).replace(/^0+(?=\d)/, "") };
      });
      request.current ||= crypto.randomUUID();
      setError("");
      start(async () => {
        try {
          const result = await activateValuationAction({ requestId: request.current, verified: true, items });
          if (result.ok) router.refresh();
          else setError(result.message);
        } catch {
          setError("ไม่ทราบผลการยืนยัน กรุณาลองส่งข้อมูลเดิมอีกครั้ง");
        }
      });
    }}>
      <fieldset disabled={pending} className="grid gap-3">
        {products.map(p => <div key={p.id} className="grid gap-2 border-t border-amber-200 py-2 sm:grid-cols-3">
          <div className="break-words"><strong>{p.sku} · {p.name}</strong><p>ในระบบ {p.stockQty}</p></div>
          <label>จำนวนที่ตรวจนับ {p.sku}
            <input className="block min-h-11 w-full rounded-lg border bg-white px-3" name={"qty-" + p.id}
              required type="number" step="1" min="0" max="2147483647" />
          </label>
          <label>มูลค่ารวม (บาท) {p.sku}
            <input className="block min-h-11 w-full rounded-lg border bg-white px-3" name={"value-" + p.id}
              required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" maxLength={21} />
          </label>
        </div>)}
        <label><input type="checkbox" required /> ตรวจสอบจำนวนและมูลค่าจริงครบทุกรายการแล้ว</label>
        <button type="submit" className="min-h-11 rounded-xl bg-stone-900 px-4 text-white disabled:opacity-50">
          {pending ? "กำลังตรวจยอด…" : "ยืนยันยอดเปิดและเริ่มเก็บต้นทุนขาย"}
        </button>
      </fieldset>
      {error && <p role="alert" className="mt-2 text-red-800">{error}</p>}
    </form>
  </details>;
}
