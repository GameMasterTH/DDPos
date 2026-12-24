"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { inputStyle, labelStyle, primaryButton, secondaryButton } from "@/components/ui/styles";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb, parseBahtToMinor } from "@/lib/currency";
import type { ActionResult } from "@/lib/server/errors";
import {
  allocateOrderAction,
  approveLateOrderAction,
  confirmOrderAction,
  fulfillOrderAction,
  previewOrderAction,
  readyOrderAction,
} from "@/modules/orders/actions";
import type { OrdersWorkspace } from "@/modules/orders/queries";
import type { ReceiptDTO } from "@/modules/sales/service";

type SelectedOrder = NonNullable<OrdersWorkspace["selected"]>;
type Quote = NonNullable<SelectedOrder["quote"]>;
type Preview = Extract<Awaited<ReturnType<typeof previewOrderAction>>, { ok: true }>["data"];

const dateTime = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
  dateStyle: "medium", timeStyle: "short", timeZone: DEFAULT_TIMEZONE,
});

function QuoteAmounts({ quote }: { quote: Quote }) {
  return (
    <div className="grid gap-2">
      <ul className="grid gap-2">
        {quote.lines.map(line => (
          <li key={line.productId} className="border-b border-border-warm pb-2">
            <div className="flex flex-wrap justify-between gap-x-3">
              <span className="min-w-0 break-words">{line.nameSnapshot} · {line.skuSnapshot}</span>
              <span>{line.qty} × {formatThb(line.unitPriceMinor)}</span>
            </div>
            {line.bundleComponentsSnapshot && (
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted" aria-label={`ส่วนประกอบ ${line.skuSnapshot}`}>
                {line.bundleComponentsSnapshot.map(part => (
                  <li key={part.productId}>{part.nameSnapshot} · {part.skuSnapshot} × {part.qty}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3">
        <dt>ยอดก่อนส่วนลด</dt><dd>{formatThb(quote.pricing.grossTotalMinor)}</dd>
        <dt>ส่วนลด</dt><dd>{formatThb(quote.pricing.discountTotalMinor)}</dd>
        <dt className="font-bold">ยอดชำระ</dt><dd className="font-bold">{formatThb(quote.pricing.netTotalMinor)}</dd>
      </dl>
    </div>
  );
}

export default function OrderLifecycle({ order, canReserve, canApproveLate, onChanged, onReceipt }: {
  order: SelectedOrder;
  canReserve: boolean;
  canApproveLate: boolean;
  onChanged: (message: string) => void;
  onReceipt: (receipt: ReceiptDTO) => void;
}) {
  const router = useRouter();
  const [quotePreview, setQuotePreview] = useState<Preview | null>(null);
  const [cash, setCash] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const submitting = useRef(false);
  const requests = useRef(new Map<string, string>());

  function run<T>(
    key: string,
    action: (requestId: string) => Promise<ActionResult<T>>,
    onSuccess: (result: T) => void,
  ) {
    if (submitting.current) return;
    setError("");
    submitting.current = true;
    startTransition(async () => {
      try {
        const requestId = requests.current.get(key) ?? crypto.randomUUID();
        requests.current.set(key, requestId);
        const response = await action(requestId);
        if (response.ok) {
          requests.current.delete(key);
          onSuccess(response.data);
        } else {
          setError(response.message);
          if (response.code === "PRICE_CHANGED") setQuotePreview(null);
          if (response.code === "PRICE_CHANGED" || response.code === "CONFLICT") router.refresh();
        }
      } catch {
        setError("ติดต่อระบบไม่ได้ ลองส่งข้อมูลเดิมอีกครั้ง");
      } finally {
        submitting.current = false;
      }
    });
  }

  const revision = { orderId: order.id, revision: order.revision };
  const held = order.reservations.length > 0;
  const requiresQuote = !order.quote || order.quoteExpired || order.catalogChanged;
  const showPreview = canReserve && requiresQuote && !(order.missedPickupDay && order.needsLateApproval);
  const total = order.quote?.pricing.netTotalMinor;
  const cashMinor = parseBahtToMinor(cash);
  const canFulfill = canReserve && order.status === "READY" && held && !requiresQuote &&
    !order.needsLateApproval && order.hasOpenShift;

  function fulfill(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canFulfill || total === undefined || cashMinor === null || cashMinor < total) return;
    run(`fulfill:${cashMinor}`, requestId => fulfillOrderAction({
      ...revision, requestId, cashReceivedMinor: cashMinor,
    }), result => {
      onReceipt(result.receipt);
      onChanged("รับเงินสดและส่งมอบแล้ว");
    });
  }

  return (
    <div className="grid gap-3 border-t border-border-warm pt-3 text-sm">
      {order.quote && (
        <section className="grid gap-2 rounded-xl bg-canvas p-3" aria-label="ใบเสนอราคาที่บันทึก">
          <h4 className="font-semibold">ใบเสนอราคาที่บันทึก</h4>
          {order.quoteExpiresAt && (
            <p className="text-muted">
              หมดอายุเมื่อถึง <time dateTime={order.quoteExpiresAt}>{dateTime.format(new Date(order.quoteExpiresAt))}</time> น. ตามเวลาไทย
            </p>
          )}
          <QuoteAmounts quote={order.quote} />
        </section>
      )}
      {held ? (
        <section className="grid gap-1 rounded-xl bg-canvas p-3" aria-label="สินค้าที่จัดจอง">
          <h4 className="font-semibold">สินค้าที่จัดจอง</h4>
          <ul>
            {order.reservations.map(item => (
              <li key={item.productId} className="flex flex-wrap justify-between gap-x-2">
                <span className="break-words">{item.name} · {item.sku}</span><span>{item.qty}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : order.status === "CONFIRMED" && <p className="text-muted">รอจัดจองให้ครบทั้งคำสั่งซื้อ</p>}
      {!canReserve && <p className="text-muted">พักการยืนยัน จัดจอง และส่งมอบ ยอดจองเดิมยังคงอยู่</p>}
      {order.quoteExpired && <p className="text-danger">ใบเสนอราคาหมดอายุ กรุณายืนยันราคาใหม่ก่อนส่งมอบ</p>}
      {order.catalogChanged && <p className="text-danger">SKU หรือส่วนประกอบเปลี่ยน กรุณาตรวจรายการและยืนยันใหม่</p>}
      {held && (order.quoteExpired || order.catalogChanged) && (
        <p className="text-muted">ยอดจองเดิมยังถูกกันไว้จนกว่าจะจัดจองใหม่สำเร็จหรือผู้จัดการยกเลิก</p>
      )}
      {order.needsLateApproval && (
        <div className="grid gap-2 rounded-xl bg-canvas p-3">
          <p>เลยเวลานัดรับ ผู้จัดการต้องอนุญาตรับล่าช้าสำหรับวันนี้ก่อนส่งมอบ</p>
          {canReserve && canApproveLate && (
            <button type="button" className={`${secondaryButton} w-fit`} disabled={pending}
              onClick={() => run("approve-late", requestId => approveLateOrderAction({ ...revision, requestId }),
                () => onChanged("อนุญาตรับล่าช้าสำหรับวันนี้แล้ว"))}>
              อนุญาตรับล่าช้า
            </button>
          )}
        </div>
      )}
      {showPreview && !quotePreview && (
        <button type="button" className={`${secondaryButton} w-fit`} disabled={pending}
          onClick={() => run("preview", () => previewOrderAction(order.id), setQuotePreview)}>
          {order.quote ? "ตรวจใบเสนอราคาใหม่" : "ตรวจใบเสนอราคา"}
        </button>
      )}
      {showPreview && quotePreview && (
        <section className="grid gap-2 rounded-xl border border-border-warm p-3" aria-label="ตรวจใบเสนอราคาก่อนยืนยัน">
          <h4 className="font-semibold">ตรวจใบเสนอราคาก่อนยืนยัน</h4>
          <QuoteAmounts quote={quotePreview} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryButton} disabled={pending}
              onClick={() => run(`confirm:${quotePreview.fingerprint}`, requestId => confirmOrderAction({
                ...revision, requestId, expectedQuote: quotePreview.fingerprint,
              }), () => onChanged("ยืนยันใบเสนอราคาแล้ว"))}>
              ยืนยันใบเสนอราคา
            </button>
            <button type="button" className={secondaryButton} disabled={pending} onClick={() => setQuotePreview(null)}>
              ปิดใบเสนอราคา
            </button>
          </div>
        </section>
      )}
      {canReserve && !requiresQuote && order.status === "CONFIRMED" && (
        <button type="button" className={`${primaryButton} w-fit`} disabled={pending}
          onClick={() => held
            ? run("ready", requestId => readyOrderAction({ ...revision, requestId }), () => onChanged("คำสั่งซื้อพร้อมรับแล้ว"))
            : run("allocate", requestId => allocateOrderAction({ ...revision, requestId }), () => onChanged("จัดจองสินค้าครบแล้ว"))}>
          {held ? "ทำเครื่องหมายพร้อมรับ" : "จัดจองสินค้า"}
        </button>
      )}
      {canReserve && order.status === "READY" && !requiresQuote && !order.needsLateApproval && !order.hasOpenShift && (
        <Link href="/shifts" className={`${secondaryButton} w-fit`}>เปิดกะของตนเองก่อนส่งมอบ</Link>
      )}
      {canFulfill && (
        <form onSubmit={fulfill} aria-label="รับเงินและส่งมอบ" className="grid max-w-sm gap-2">
          <label className={labelStyle}>เงินสดที่รับ (บาท)
            <input className={inputStyle} inputMode="decimal" maxLength={20} required disabled={pending}
              value={cash} onChange={event => setCash(event.target.value)} />
          </label>
          {cashMinor !== null && total !== undefined && cashMinor >= total && <p>เงินทอน {formatThb(cashMinor - total)}</p>}
          <button type="submit" className={primaryButton}
            disabled={pending || cashMinor === null || total === undefined || cashMinor < total}>
            รับเงินสดและส่งมอบ
          </button>
        </form>
      )}
      {error && <p role="alert" className="text-danger">{error}</p>}
      {pending && <p role="status" className="text-muted">กำลังดำเนินการ…</p>}
    </div>
  );
}
