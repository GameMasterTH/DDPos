"use client";

import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

type DialogProps = {
  title: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
};

export default function Dialog({
  title, onClose, busy = false, children, footer, width = "max-w-md",
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (!dialog.showModal) {
      dialog.open = true;
      return;
    }
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-busy={busy}
      onCancel={event => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={event => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
      className={`fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-auto overscroll-contain scroll-pt-20 rounded-2xl border border-border-warm bg-surface text-ink shadow-xl backdrop:bg-ink/45 backdrop:backdrop-blur-[1px] ${width}`}>
      <header className="no-print sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border-warm bg-surface px-5 py-3">
        <h2 id={titleId} className="text-lg font-bold tracking-tight">{title}</h2>
        <button type="button" aria-label="ปิดหน้าต่าง" disabled={busy} onClick={onClose}
          className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-(--radius-sm) text-muted transition-colors hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-45">
          <X size={18} aria-hidden />
        </button>
      </header>
      <div className="p-5">{children}</div>
      {footer && (
        <footer className="flex flex-wrap justify-end gap-2 border-t border-border-warm bg-canvas px-5 py-4">
          {footer}
        </footer>
      )}
    </dialog>
  );
}
