"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import type { GlobalSearchResults } from "@/lib/server/global-search";

export default function GlobalSearch({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const [response, setResponse] = useState<{ query: string; data: GlobalSearchResults | null }>();
  const query = input.trim();

  useEffect(() => {
    if (!query) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const result = await fetch(`/api/global-search?${new URLSearchParams({ q: query })}`, { signal: controller.signal });
        if (!result.ok) throw new Error("Search failed");
        const data: GlobalSearchResults = await result.json();
        if (!controller.signal.aborted) setResponse({ query, data });
      } catch {
        if (!controller.signal.aborted) setResponse({ query, data: null });
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const data = query && response?.query === query ? response.data : undefined;
  const groups = data ? [
    { title: "เมนู", items: data.menu },
    { title: "สินค้า", items: data.products },
    { title: "ออร์เดอร์", items: data.orders },
    { title: "ใบเสร็จ", items: data.sales },
  ] : [];
  const firstResult = groups.find(({ items }) => items.length)?.items[0];

  return (
    <Dialog title="ค้นหาทั่วระบบ" onClose={onClose} width="max-w-xl">
      <form role="search" onSubmit={(event) => {
        event.preventDefault();
        if (firstResult) {
          router.push(firstResult.href);
          onClose();
        }
      }}>
        <label className="flex min-h-12 items-center gap-2 rounded-xl border border-border-warm bg-canvas px-3 focus-within:border-primary">
          <Search size={19} aria-hidden className="text-muted" />
          <input data-initial-focus type="search" autoComplete="off" maxLength={100} value={input}
            aria-label="ค้นหาเมนู สินค้า หรือเลขที่ใบเสร็จ" placeholder="ค้นหาเมนู สินค้า หรือเลขที่ใบเสร็จ"
            onChange={(event) => setInput(event.target.value)} className="min-w-0 flex-1 py-2 text-sm outline-none!" />
        </label>
      </form>
      {!query && <p className="mt-3 text-sm text-muted">พิมพ์ชื่อเมนู ชื่อสินค้า SKU หรือเลขที่ใบเสร็จ</p>}
      {query && data === undefined && <p role="status" className="mt-3 text-sm text-muted">กำลังค้นหา…</p>}
      {data === null && <p role="alert" className="mt-3 text-sm text-danger">ค้นหาไม่สำเร็จ ลองพิมพ์คำค้นอีกครั้ง</p>}
      {data && !firstResult && <p role="status" className="mt-3 text-sm text-muted">ไม่พบผลการค้นหา</p>}
      <div className="space-y-3">
        {groups.filter(({ items }) => items.length > 0).map(({ title, items }) => (
          <section key={title} aria-label={title}>
            <h3 className="mt-3 border-b border-border-warm pb-1 text-xs font-semibold text-muted">{title}</h3>
            <ul>
              {items.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} onNavigate={onClose} className="flex min-h-11 flex-wrap items-center gap-x-2 rounded-lg px-2 py-1 text-sm font-medium hover:bg-surface-warm/60">
                    <span className="break-all">{item.label}</span>
                    {"detail" in item && typeof item.detail === "string" && <span className="text-xs text-muted">{item.detail}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
