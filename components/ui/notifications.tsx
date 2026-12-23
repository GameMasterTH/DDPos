"use client";

import Link from "next/link";
import { useId, useRef } from "react";
import { BellRing, Check, CheckCircle, MessageCircle, TriangleAlert } from "lucide-react";
import type { NotificationItem } from "@/lib/server/notifications";

const notificationDate = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok", dateStyle: "short", timeStyle: "short",
});

const styles = {
  alert: { icon: TriangleAlert, color: "bg-warning-bg text-warning" },
  message: { icon: MessageCircle, color: "bg-surface-warm text-primary" },
  success: { icon: CheckCircle, color: "bg-success-bg text-success" },
};

export default function Notifications({
  className, items, open, onOpenChange, pendingId, loadError, readError, onRetry, onMarkRead,
}: {
  className: string;
  items?: NotificationItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pendingId?: string;
  loadError: string;
  readError: string;
  onRetry: () => void;
  onMarkRead: (id: string) => Promise<boolean>;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const unreadCount = items?.filter((item) => !item.read).length ?? 0;

  return (
    <>
      <button type="button" popoverTarget={id} aria-haspopup="dialog" aria-expanded={open}
        aria-label={unreadCount ? `การแจ้งเตือน ยังไม่อ่าน ${unreadCount} รายการ` : "การแจ้งเตือน"}
        title="การแจ้งเตือน"
        className={`${className} relative rounded-full border border-border-warm bg-surface aria-expanded:bg-surface-warm aria-expanded:text-primary`}>
        <BellRing size={20} aria-hidden />
        {unreadCount > 0 && (
          <span data-notification-count aria-hidden className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[10px] leading-none font-bold text-white tabular-nums ring-2 ring-surface">
            {unreadCount}
          </span>
        )}
      </button>
      <div ref={panel} id={id} popover="auto" role="dialog" aria-labelledby={`${id}-title`}
        onToggle={(event) => onOpenChange(event.currentTarget.matches(":popover-open"))}
        className="fixed inset-auto top-[calc(4.5rem_+_env(safe-area-inset-top))] right-3 m-0 max-h-[min(28rem,calc(100dvh_-_5.5rem_-_env(safe-area-inset-top)))] w-[min(24rem,calc(100%_-_1.5rem))] overflow-y-auto overscroll-contain rounded-2xl border border-border-warm bg-surface text-ink shadow-xl supports-[top:anchor(bottom)]:top-[calc(anchor(bottom,calc(4rem_+_env(safe-area-inset-top)))_+_0.5rem)] supports-[left:anchor(center)]:right-auto supports-[left:anchor(center)]:left-[clamp(0.75rem,calc(anchor(center,100%)_-_12rem),max(0.75rem,calc(100%_-_24.75rem)))]">
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-border-warm bg-surface px-4 py-3">
          <h2 id={`${id}-title`} className="text-base font-bold">การแจ้งเตือน</h2>
          {unreadCount > 0 && <span className="rounded-full bg-surface-warm px-2.5 py-1 text-xs font-semibold text-primary">ยังไม่อ่าน {unreadCount}</span>}
        </div>
        {loadError && (
          <div role="alert" className="mx-3 mt-3 flex items-center justify-between gap-2 rounded-xl bg-danger-bg p-2 text-sm text-danger">
            <span>{loadError}</span>
            <button type="button" onClick={onRetry} className="min-h-9 shrink-0 cursor-pointer rounded-md px-2 font-semibold hover:bg-surface">ลองอีกครั้ง</button>
          </div>
        )}
        {readError && <p role="alert" className="mx-3 mt-3 rounded-xl bg-danger-bg p-2 text-sm text-danger">{readError}</p>}
        {!items && !loadError && <p role="status" className="px-4 py-6 text-sm text-muted">กำลังโหลดการแจ้งเตือน…</p>}
        {items?.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted">ยังไม่มีการแจ้งเตือน</p>}
        {!!items?.length && (
          <ul className="divide-y divide-border-warm px-2 py-1">
            {items.map((item) => {
              const { icon: Icon, color } = styles[item.kind];
              return (
                <li key={item.id} className={`my-1 flex items-center gap-1 rounded-xl ${item.read ? "" : "bg-surface-warm/35"}`}>
                  <Link href={item.href} onNavigate={() => panel.current?.hidePopover()}
                    className="flex min-w-0 flex-1 items-start gap-3 rounded-xl px-2.5 py-3 text-sm hover:bg-surface-warm/60">
                    <span className={`grid size-9 shrink-0 place-items-center rounded-full ${color}`}><Icon size={18} aria-hidden /></span>
                    <span className="min-w-0 wrap-break-word">
                      <span className={`block ${item.read ? "font-medium" : "font-bold"}`}>{item.title}</span>
                      <span className="mt-1 block text-xs text-muted">{item.actorName} · <time dateTime={item.createdAt}>{notificationDate.format(new Date(item.createdAt))}</time></span>
                    </span>
                  </Link>
                  {!item.read && (
                    <button type="button" onClick={(event) => {
                      if (pendingId !== undefined) return;
                      const button = event.currentTarget;
                      const link = button.parentElement?.querySelector("a");
                      void onMarkRead(item.id).then((saved) => {
                        if (saved && document.activeElement === button) link?.focus();
                      });
                    }} aria-disabled={pendingId !== undefined}
                      aria-label={`ทำเครื่องหมายว่าอ่านแล้ว ${item.title}`} title="ทำเครื่องหมายว่าอ่านแล้ว"
                      className="mr-1 grid size-11 shrink-0 cursor-pointer place-items-center rounded-xl text-primary hover:bg-surface-warm aria-disabled:opacity-50">
                      <Check size={17} aria-hidden />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {items?.length === 20 && <p className="border-t border-border-warm px-4 py-2 text-xs text-muted">แสดง 20 รายการล่าสุด</p>}
      </div>
    </>
  );
}
