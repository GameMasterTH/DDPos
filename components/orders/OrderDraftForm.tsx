"use client";

import { type FormEvent, useRef, useState, useTransition } from "react";
import { inputStyle, labelStyle, primaryButton, secondaryButton } from "@/components/ui/styles";
import { createOrderAction, searchOrderProductsAction } from "@/modules/orders/actions";
import type { OrderProduct } from "@/modules/orders/queries";

const MAX_LINES = 100;
const MAX_QUANTITY = 10_000;
type Line = OrderProduct & { quantity: string };

export default function OrderDraftForm({ onCreated }: { onCreated: (orderId: string) => void }) {
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<OrderProduct[]>([]);
  const [searchMessage, setSearchMessage] = useState("");
  const [searchPending, startSearch] = useTransition();
  const [lines, setLines] = useState<Line[]>([]);
  const [pickupAt, setPickupAt] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const submitting = useRef(false);
  const requests = useRef(new Map<string, string>());

  function findProducts(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!search.trim() || searchPending) return;
    setSearchMessage("");
    startSearch(async () => {
      try {
        const response = await searchOrderProductsAction(search.trim());
        setResults(response.ok ? response.data : []);
        setSearchMessage(response.ok ? (response.data.length ? "" : "ไม่พบสินค้า") : response.message);
      } catch {
        setResults([]);
        setSearchMessage("ค้นหาสินค้าไม่ได้ ลองอีกครั้ง");
      }
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const pickup = new Date(`${pickupAt}:00+07:00`);
    if (Number.isNaN(pickup.getTime())) {
      setError("ระบุวันและเวลานัดรับ");
      return;
    }
    const items = lines.map(({ id, quantity }) => ({ productId: id, qty: Number(quantity) }));
    if (!items.length || items.some(({ qty }) => !Number.isInteger(qty) || qty < 1 || qty > MAX_QUANTITY)) {
      setError("เลือกสินค้าและระบุจำนวนเต็มตั้งแต่ 1 ถึง 10,000");
      return;
    }
    items.sort((a, b) => a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0);
    const payload = { pickupAt: pickup.toISOString(), items };
    const key = JSON.stringify(payload);
    setError("");
    submitting.current = true;
    startTransition(async () => {
      try {
        const requestId = requests.current.get(key) ?? crypto.randomUUID();
        requests.current.set(key, requestId);
        const result = await createOrderAction({ requestId, ...payload });
        if (result.ok) {
          requests.current.delete(key);
          setLines([]);
          setPickupAt("");
          onCreated(result.data.orderId);
        } else {
          setError(result.message);
        }
      } catch {
        setError("ติดต่อระบบไม่ได้ ลองส่งข้อมูลเดิมอีกครั้ง");
      } finally {
        submitting.current = false;
      }
    });
  }

  return (
    <div className="grid gap-4">
      <form onSubmit={findProducts} aria-label="ค้นหาสินค้าสำหรับคำสั่งซื้อ" className="flex flex-wrap items-end gap-2">
        <label className={`${labelStyle} min-w-40 flex-1`}>
          ชื่อสินค้าหรือ SKU
          <input className={inputStyle} value={search} onChange={(event) => setSearch(event.target.value)}
            required maxLength={120} disabled={searchPending || pending} />
        </label>
        <button type="submit" className={secondaryButton} disabled={searchPending || pending}>
          {searchPending ? "กำลังค้นหา…" : "ค้นหาสินค้า"}
        </button>
      </form>
      {searchMessage && <p role="status" className="text-sm text-muted">{searchMessage}</p>}
      {results.length > 0 && (
        <ul className="grid gap-1" aria-label="ผลค้นหาสินค้า">
          {results.map((product) => {
            const added = lines.some(({ id }) => id === product.id);
            return (
              <li key={product.id}>
                <button type="button" className={`${secondaryButton} w-full justify-between text-left`}
                  aria-label={`เพิ่ม ${product.sku}`} disabled={pending || added || lines.length >= MAX_LINES}
                  onClick={() => setLines((previous) => previous.some(({ id }) => id === product.id)
                    || previous.length >= MAX_LINES ? previous : [...previous, { ...product, quantity: "1" }])}>
                  <span className="min-w-0 break-words">{product.name} · {product.sku}</span>
                  <span className="shrink-0">{added ? "เพิ่มแล้ว" : "เพิ่ม"}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form className="grid gap-3 border-t border-border-warm pt-4" onSubmit={submit} aria-label="สร้างคำสั่งซื้อ">
        <fieldset className="grid min-w-0 gap-3" disabled={pending}>
          <label className={labelStyle}>
            เวลานัดรับ (กรุงเทพฯ)
            <input type="datetime-local" className={`${inputStyle} max-w-xs`} required value={pickupAt}
              onChange={(event) => setPickupAt(event.target.value)} />
          </label>
          {lines.length > 0 && (
            <ul className="grid gap-2" aria-label="สินค้าในคำสั่งซื้อ">
              {lines.map((line) => (
                <li key={line.id} className="flex flex-wrap items-end gap-2 rounded-lg border border-border-warm p-2">
                  <span className="min-w-28 flex-1 break-words py-2 text-sm">{line.name} · {line.sku}</span>
                  <label className={`${labelStyle} w-24`}>
                    จำนวน
                    <input className={inputStyle} type="number" min={1} max={MAX_QUANTITY} step={1} required
                      aria-label={`จำนวน ${line.sku}`} value={line.quantity}
                      onChange={(event) => {
                        const quantity = event.target.value;
                        setLines((previous) => previous.map((item) => item.id === line.id ? { ...item, quantity } : item));
                      }} />
                  </label>
                  <button type="button" className={secondaryButton} aria-label={`ลบ ${line.sku}`}
                    onClick={() => setLines((previous) => previous.filter(({ id }) => id !== line.id))}>ลบ</button>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        {error && <p role="alert" className="rounded-lg bg-danger-bg p-3 text-sm text-danger">{error}</p>}
        <button type="submit" className={`${primaryButton} w-fit`} disabled={pending || lines.length === 0}>
          {pending ? "กำลังบันทึก…" : "บันทึกฉบับร่าง"}
        </button>
      </form>
    </div>
  );
}
