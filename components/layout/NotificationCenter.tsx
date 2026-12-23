"use client";

import { useEffect, useRef, useState } from "react";
import Notifications from "@/components/ui/notifications";
import type { NotificationItem } from "@/lib/server/notifications";

export default function NotificationCenter({ className }: { className: string }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>();
  const [loadError, setLoadError] = useState("");
  const [readError, setReadError] = useState("");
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
          setLoadError("");
        }
      } catch {
        if (!controller.signal.aborted) setLoadError("โหลดการแจ้งเตือนไม่สำเร็จ");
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
    setReadError("");
    try {
      const result = await fetch("/api/notifications", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }),
      });
      if (!result.ok) throw new Error("Could not mark notification read");
      recentlyRead.current.add(id);
      setItems((current) => current?.map((item) => item.id === id ? { ...item, read: true } : item));
      return true;
    } catch {
      setReadError("บันทึกสถานะการอ่านไม่สำเร็จ ลองอีกครั้งได้");
      return false;
    } finally {
      setPendingId(undefined);
    }
  }

  return (
    <Notifications className={className} items={items} open={open} onOpenChange={setOpen}
      pendingId={pendingId} loadError={loadError} readError={readError} onMarkRead={markRead}
      onRetry={() => setRetry((value) => value + 1)} />
  );
}
