"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Bell, Check } from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import type { NotificationItem } from "@/lib/server/notifications";

const notificationDate = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok", dateStyle: "short", timeStyle: "short",
});

export default function NotificationCenter({ className }: { className: string }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>();
  const [error, setError] = useState("");
  const [pendingId, setPendingId] = useState<string>();
  const [retry, setRetry] = useState(0);
  const recentlyRead = useRef(new Set<string>());

  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const response = await fetch("/api/notifications", { signal: controller.signal });
        if (!response.ok) throw new Error("Could not load notifications");
        const data: NotificationItem[] = await response.json();
        if (!controller.signal.aborted) {
          setItems(data.map((item) => ({ ...item, read: item.read || recentlyRead.current.has(item.id) })));
          setError("");
        }
      } catch {
        if (!controller.signal.aborted) setError("โหลดการแจ้งเตือนไม่สำเร็จ");
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [open, retry]);

  async function markRead(id: string) {
    setPendingId(id);
    try {
      const result = await fetch("/api/notifications", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }),
      });
      if (!result.ok) throw new Error("Could not mark notification read");
      recentlyRead.current.add(id);
      setItems((current) => current?.map((item) => item.id === id ? { ...item, read: true } : item));
      setError("");
    } catch {
      setError("บันทึกสถานะการอ่านไม่สำเร็จ ลองอีกครั้งได้");
    } finally {
      setPendingId(undefined);
    }
  }

  const hasUnread = items?.some((item) => !item.read);
  return (
    <>
      <button type="button" aria-label={hasUnread ? "การแจ้งเตือน มีข้อความยังไม่อ่าน" : "การแจ้งเตือน"}
        title="การแจ้งเตือน" aria-haspopup="dialog" aria-expanded={open} className={`${className} relative`} onClick={() => setOpen(true)}>
        <Bell size={21} aria-hidden />
        {hasUnread && <span aria-hidden className="absolute top-2 right-2 size-2.5 rounded-full bg-warning ring-2 ring-surface" />}
      </button>
      {open && <Dialog title="การแจ้งเตือน" onClose={() => setOpen(false)}>
        {error && (
          <div role="alert" className="mb-3 flex items-center justify-between gap-2 rounded-lg bg-danger-bg p-2 text-sm text-danger">
            <span>{error}</span>
            <button type="button" onClick={() => setRetry((value) => value + 1)} className="shrink-0 cursor-pointer rounded-md px-2 py-1 font-semibold hover:bg-surface">ลองอีกครั้ง</button>
          </div>
        )}
        {!items && !error && <p role="status" className="text-sm text-muted">กำลังโหลดการแจ้งเตือน…</p>}
        {items?.length === 0 && <p className="text-sm text-muted">ยังไม่มีการแจ้งเตือน</p>}
        {items?.length === 20 && <p className="mb-2 text-xs text-muted">แสดง 20 รายการล่าสุด</p>}
        {!!items?.length && <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className={`flex items-start gap-2 rounded-xl border border-border-warm p-2 ${item.read ? "" : "bg-surface-warm/50"}`}>
              <Link href={item.href} onNavigate={() => setOpen(false)} className="min-w-0 flex-1 rounded-lg px-2 py-1.5 text-sm hover:underline">
                <span className={`block ${item.read ? "" : "font-bold"}`}>{item.title}</span>
                <span className="mt-1 block text-xs text-muted">{item.actorName} · <time dateTime={item.createdAt}>{notificationDate.format(new Date(item.createdAt))}</time></span>
              </Link>
              {!item.read && <button type="button" onClick={() => void markRead(item.id)} disabled={pendingId !== undefined}
                aria-label={`ทำเครื่องหมายว่าอ่านแล้ว ${item.title}`} title="ทำเครื่องหมายว่าอ่านแล้ว"
                className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-primary hover:bg-surface disabled:opacity-50">
                <Check size={18} aria-hidden />
              </button>}
            </li>
          ))}
        </ul>}
      </Dialog>}
    </>
  );
}
