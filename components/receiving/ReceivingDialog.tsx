import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { iconButton } from "./styles";

export default function ReceivingDialog({ title, wide, pending, error, onClose, children }: {
  title: string;
  wide: boolean;
  pending: boolean;
  error: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    element.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => element.close();
  }, []);

  useEffect(() => {
    if (error) errorMessage.current?.scrollIntoView({ block: "nearest" });
  }, [error]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        if (!pending) onClose();
      }}
      onClick={event => {
        if (event.target === event.currentTarget && !pending) onClose();
      }}
      className={`fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-auto scroll-pt-20 rounded-2xl border border-border-warm bg-surface text-ink shadow-xl backdrop:bg-ink/45 backdrop:backdrop-blur-[1px] ${wide ? "max-w-[720px]" : "max-w-md"}`}>
      <div className="px-5 pb-5 sm:px-6 sm:pb-6">
        <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border-warm bg-surface py-3 sm:py-4">
          <h2 id={titleId} className="text-lg font-bold tracking-tight sm:text-xl">{title}</h2>
          <button type="button" aria-label="ปิดหน้าต่าง" disabled={pending} onClick={onClose} className={iconButton}>
            <X size={18} aria-hidden />
          </button>
        </header>
        <div className="pt-4">
          {error && <p ref={errorMessage} role="alert" className="mb-4 rounded-[10px] border border-danger/25 bg-danger-bg px-3 py-2 text-sm text-danger">{error}</p>}
          {children}
        </div>
      </div>
    </dialog>
  );
}
