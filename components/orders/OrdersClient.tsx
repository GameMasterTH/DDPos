"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import ReceiptModal from "@/components/pos/ReceiptModal";
import Dialog from "@/components/ui/Dialog";
import { dangerButton, inputStyle, labelStyle, pageStyle, panelStyle, secondaryButton, titleStyle } from "@/components/ui/styles";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE } from "@/lib/currency";
import { cancelOrderAction } from "@/modules/orders/actions";
import type { OrdersWorkspace } from "@/modules/orders/queries";
import { getSaleReceiptAction } from "@/modules/sales/actions";
import type { ReceiptDTO } from "@/modules/sales/service";
import OrderDraftForm from "./OrderDraftForm";
import OrderLifecycle from "./OrderLifecycle";

const statusLabels = {
  PENDING: "ฉบับร่าง",
  CONFIRMED: "ยืนยันแล้ว",
  READY: "พร้อมรับ",
  COMPLETED: "รับสินค้าแล้ว",
  CANCELLED: "ยกเลิกแล้ว",
};
const pickupFormatter = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
  dateStyle: "medium", timeStyle: "short", timeZone: DEFAULT_TIMEZONE,
});

function orderPath(page: number, search: string, orderId?: string) {
  const params = new URLSearchParams();
  if (page > 1) params.set("page", String(page));
  if (search) params.set("q", search);
  if (orderId) params.set("order", orderId);
  return params.size ? `/orders?${params}` : "/orders";
}

type SelectedOrder = NonNullable<OrdersWorkspace["selected"]>;

function CancelOrder({ order, onCancelled }: { order: SelectedOrder; onCancelled: () => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<string | null>(null);
  const submitting = useRef(false);
  const [pending, startTransition] = useTransition();
  const label = order.status === "PENDING" ? "ยกเลิกฉบับร่าง" : "ยกเลิกคำสั่งซื้อ";

  function confirmCancellation() {
    if (submitting.current) return;
    setError("");
    submitting.current = true;
    startTransition(async () => {
      try {
        const requestId = request.current ?? crypto.randomUUID();
        request.current = requestId;
        const response = await cancelOrderAction({ requestId, orderId: order.id, revision: order.revision });
        if (response.ok) {
          setOpen(false);
          onCancelled();
        } else {
          setError(response.message);
        }
      } catch {
        setError("ติดต่อระบบไม่ได้ ลองส่งข้อมูลเดิมอีกครั้ง");
      } finally {
        submitting.current = false;
      }
    });
  }

  return (
    <>
      <button className={`${secondaryButton} w-fit`} type="button" onClick={() => setOpen(true)}>{label}</button>
      {open && (
        <Dialog title={label} busy={pending} onClose={() => setOpen(false)} footer={
          <>
            <button type="button" className={secondaryButton} disabled={pending} data-initial-focus
              onClick={() => setOpen(false)}>กลับ</button>
            <button type="button" className={dangerButton} disabled={pending} onClick={confirmCancellation}>
              {pending ? "กำลังยกเลิก…" : "ยืนยันยกเลิก"}
            </button>
          </>
        }>
          <p className="break-words text-sm">ยกเลิกคำสั่งซื้อ {order.orderNo}</p>
          {order.reservations.length > 0 && <p className="mt-2 text-sm">ยอดจองทั้งหมดจะถูกคืนเป็นจำนวนพร้อมขาย</p>}
          {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
        </Dialog>
      )}
    </>
  );
}

export default function OrdersClient({ workspace, page, orderNo, canCancel, canReserve, invalidSelection }: {
  workspace: OrdersWorkspace;
  page: number;
  orderNo: string;
  canCancel: boolean;
  canReserve: boolean;
  invalidSelection: boolean;
}) {
  const router = useRouter();
  const [feedback, setFeedback] = useState("");
  const [receiptError, setReceiptError] = useState("");
  const [receipt, setReceipt] = useState<{ data: ReceiptDTO; reprint: boolean } | null>(null);
  const [loadingReceipt, startReceipt] = useTransition();
  const { orders, selected, hasNextPage } = workspace;

  function showCompletedReceipt(saleId: string) {
    setReceiptError("");
    startReceipt(async () => {
      try {
        const result = await getSaleReceiptAction(saleId);
        if (result.ok) setReceipt({ data: result.data, reprint: true });
        else setReceiptError(result.message);
      } catch {
        setReceiptError("เปิดใบเสร็จไม่ได้ ลองอีกครั้ง");
      }
    });
  }

  return (
    <div className={pageStyle}>
      <h1 className={titleStyle}>คำสั่งซื้อ</h1>
      {feedback && <p role="status" className="rounded-lg bg-success-bg p-3 text-sm text-success">{feedback}</p>}
      <section className={`${panelStyle} grid gap-3 p-4`} aria-labelledby="order-draft-heading">
        <h2 id="order-draft-heading" className="font-bold">สร้างฉบับร่าง</h2>
        <OrderDraftForm onCreated={(id) => {
          setFeedback("บันทึกฉบับร่างแล้ว");
          router.replace(orderPath(1, "", id), { scroll: false });
        }} />
      </section>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <section className={`${panelStyle} grid min-w-0 gap-3 p-4 xl:order-2`} aria-labelledby="order-detail-heading">
          <h2 id="order-detail-heading" className="font-bold">รายละเอียดคำสั่งซื้อ</h2>
          {selected ? (
            <>
              <div>
                <h3 className="break-words font-semibold">{selected.orderNo}</h3>
                <time className="text-sm text-muted" dateTime={selected.pickupAt}>
                  นัดรับ {pickupFormatter.format(new Date(selected.pickupAt))}
                </time>
              </div>
              <p className="text-sm">{statusLabels[selected.status]}</p>
              <ul className="grid gap-1 rounded-xl bg-canvas p-3 text-sm">
                {selected.items.map((item) => (
                  <li key={item.productId} className="flex justify-between gap-2">
                    <span className="min-w-0 break-words">{item.nameSnapshot} · {item.skuSnapshot}</span>
                    <span>{item.qty}</span>
                  </li>
                ))}
              </ul>
              {(canReserve || selected.quote || selected.reservations.length > 0) &&
                selected.status !== "COMPLETED" && selected.status !== "CANCELLED" && (
                <OrderLifecycle key={`${selected.id}:${selected.revision}`} order={selected}
                  canReserve={canReserve} canApproveLate={canCancel}
                  onChanged={message => { setFeedback(message); router.refresh(); }}
                  onReceipt={data => setReceipt({ data, reprint: false })} />
              )}
              {canCancel && selected.status !== "COMPLETED" && selected.status !== "CANCELLED" && (
                <CancelOrder key={`${selected.id}:${selected.revision}`} order={selected}
                  onCancelled={() => {
                    setFeedback(selected.status === "PENDING" ? "ยกเลิกฉบับร่างแล้ว" : "ยกเลิกคำสั่งซื้อแล้ว");
                    router.refresh();
                  }} />
              )}
              {selected.receipt && (
                <div className="grid gap-1">
                  <p className="text-sm">ใบเสร็จ {selected.receipt.invoiceNo}{selected.receipt.voided ? " · คืนเงินแล้ว" : ""}</p>
                  <button type="button" className={`${secondaryButton} w-fit`} disabled={loadingReceipt}
                    onClick={() => showCompletedReceipt(selected.receipt!.id)}>ดูใบเสร็จ</button>
                  {receiptError && <p role="alert" className="text-sm text-danger">{receiptError}</p>}
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-muted">{invalidSelection ? "ไม่พบคำสั่งซื้อที่เลือก" : "เลือกคำสั่งซื้อจากรายการ"}</p>
          )}
        </section>
        <section className={`${panelStyle} grid min-w-0 gap-3 p-4 xl:order-1`} aria-labelledby="order-list-heading">
          <h2 id="order-list-heading" className="font-bold">รายการคำสั่งซื้อ</h2>
          <form action="/orders" aria-label="ค้นหาคำสั่งซื้อ" className="flex flex-wrap items-end gap-2">
            <label className={`${labelStyle} flex-1`}>
              เลขคำสั่งซื้อ
              <input name="q" defaultValue={orderNo} key={orderNo} maxLength={64} className={inputStyle} />
            </label>
            <button type="submit" className={secondaryButton}>ค้นหา</button>
          </form>
          {orders.length ? (
            <ul className="grid gap-2">
              {orders.map((order) => (
                <li key={order.id}>
                  <Link href={orderPath(page, orderNo, order.id)} onClick={() => setFeedback("")}
                    aria-current={selected?.id === order.id ? "true" : undefined}
                    className="grid min-h-11 rounded-xl border border-border-warm px-3 py-2 text-sm hover:bg-canvas aria-current:border-primary">
                    <span className="break-words font-semibold">{order.orderNo}</span>
                    <span className="text-muted">{statusLabels[order.status]} · {pickupFormatter.format(new Date(order.pickupAt))}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">ไม่พบคำสั่งซื้อ</p>}
          {(page > 1 || hasNextPage) && (
            <nav className="flex flex-wrap gap-2" aria-label="หน้ารายการคำสั่งซื้อ">
              {page > 1 && <Link className={secondaryButton} href={orderPath(page - 1, orderNo)}>หน้าก่อนหน้า</Link>}
              {hasNextPage && <Link className={secondaryButton} href={orderPath(page + 1, orderNo)}>หน้าถัดไป</Link>}
            </nav>
          )}
        </section>
      </div>
      {receipt && <ReceiptModal receipt={receipt.data} isReprint={receipt.reprint} onClose={() => setReceipt(null)} />}
    </div>
  );
}
