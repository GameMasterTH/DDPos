"use client";

import Dialog from "@/components/ui/Dialog";
import { primaryButton, secondaryButton } from "@/components/ui/styles";
import { Printer } from "lucide-react";
import { useState } from "react";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb } from "@/lib/currency";
import type { ReceiptDTO } from "@/modules/sales/service";

type ReceiptPaperSize = "A4" | "80mm" | "58mm";

const PAPER_SIZE_STORAGE_KEY = "ddpos_receipt_paper_size";

const PAPER_SIZE_OPTIONS: { value: ReceiptPaperSize; label: string }[] = [
  { value: "A4", label: "A4 (Default)" },
  { value: "80mm", label: "80mm" },
  { value: "58mm", label: "58mm" },
];

const MODAL_WIDTH_BY_SIZE: Record<ReceiptPaperSize, string> = {
  A4: "max-w-lg",
  "80mm": "max-w-sm",
  "58mm": "max-w-xs",
};

function isValidPaperSize(value: string | null): value is ReceiptPaperSize {
  return value === "A4" || value === "80mm" || value === "58mm";
}

interface ReceiptModalProps {
  receipt: ReceiptDTO;
  isReprint?: boolean;
  onClose: () => void;
}

export default function ReceiptModal({
  receipt,
  isReprint = false,
  onClose,
}: ReceiptModalProps) {
  const [paperSize, setPaperSize] = useState<ReceiptPaperSize>(() => {
    if (typeof window === "undefined") {
      return "A4";
    }
    try {
      const saved = window.localStorage.getItem(PAPER_SIZE_STORAGE_KEY);
      return isValidPaperSize(saved) ? saved : "A4";
    } catch {
      return "A4";
    }
  });

  const handlePaperSizeChange = (next: ReceiptPaperSize) => {
    setPaperSize(next);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(PAPER_SIZE_STORAGE_KEY, next);
      } catch {
        // Ignore storage write errors (e.g. private mode / quota exceeded)
      }
    }
  };

  const formattedDate = new Date(receipt.createdAt).toLocaleString(
    DEFAULT_LOCALE,
    { timeZone: DEFAULT_TIMEZONE },
  );

  return (
    <Dialog title="Transaction Receipt" width={`print-overlay ${MODAL_WIDTH_BY_SIZE[paperSize]}`} onClose={onClose}>
      <div
        id="receipt"
        data-paper-size={paperSize}
        className="text-ink [overflow-wrap:anywhere]">
        <div className="mb-5 border-b border-border-warm pb-4 text-center">
          <h2 className="break-words text-2xl font-bold text-ink">
            {receipt.storeSnapshot.storeName}
          </h2>

          {receipt.storeSnapshot.address && (
            <p className="mt-1 break-words text-sm text-muted">
              {receipt.storeSnapshot.address}
            </p>
          )}

          {receipt.storeSnapshot.contact && (
            <p className="break-words text-sm text-muted">
              {receipt.storeSnapshot.contact}
            </p>
          )}

          <p className="hidden print:block">Transaction Receipt</p>

          {(isReprint || receipt.status === "VOIDED") && (
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
              {isReprint && (
                <p className="inline-block rounded border border-warning/40 bg-warning-bg px-3 py-1 text-xs font-bold uppercase text-warning">
                  สำเนา (REPRINT)
                </p>
              )}

              {receipt.status === "VOIDED" && (
                <p className="inline-block rounded bg-danger-bg px-3 py-1 text-xs font-bold uppercase text-danger">
                  VOIDED
                </p>
              )}
            </div>
          )}
        </div>

        <div className="space-y-1 text-sm text-ink">
          <p className="break-all">
            <strong>Invoice :</strong> {receipt.invoiceNo}
          </p>

          <p>
            <strong>Date :</strong> {formattedDate}
          </p>

          <p>
            <strong>Cashier :</strong> {receipt.cashierName}
          </p>

          <p>
            <strong>Payment :</strong> {receipt.payment.method}
          </p>
        </div>

        <hr className="my-5 border-border-warm" />

        <div className="space-y-3">
          {receipt.items.map((item) => (
            <div key={item.id} className="receipt-item flex justify-between gap-4">
              <div className="min-w-0">
                <p className="break-words font-medium text-ink">
                  {item.nameSnapshot}
                </p>

                {item.skuSnapshot && (
                  <p className="break-words text-xs text-muted">
                    SKU: {item.skuSnapshot}
                  </p>
                )}

                <p className="text-sm text-muted tabular-nums">
                  {item.unitNameSnapshot && item.unitNameSnapshot !== "pcs"
                    ? `${item.qty} ${item.unitNameSnapshot} × ${formatThb(item.unitPriceMinor)}`
                    : `${item.qty} × ${formatThb(item.unitPriceMinor)}`}
                </p>
              </div>

              <p className="shrink-0 font-semibold text-ink tabular-nums">
                {formatThb(item.lineTotalMinor)}
              </p>
            </div>
          ))}
        </div>

        <hr className="my-6 border-border-warm" />

        <div className="space-y-2">
          <div className="flex justify-between tabular-nums">
            <span>Total Item</span>
            <span>{receipt.totalItems}</span>
          </div>

          {(receipt.discountTotalMinor ?? 0) > 0 ? (
            <>
              <div className="flex justify-between tabular-nums">
                <span>Gross Subtotal</span>
                <span>
                  {formatThb(receipt.grossTotalMinor ?? receipt.subtotalMinor)}
                </span>
              </div>

              {(receipt.discounts?.length ?? 0) > 0 ? (
                receipt.discounts!.map((discount) => (
                  <div
                    key={discount.id}
                    className="flex justify-between gap-4 text-sm text-success">
                    <span className="break-words">
                      {discount.promotionNameSnapshot}
                    </span>
                    <span className="shrink-0 font-medium tabular-nums">
                      -{formatThb(discount.discountMinor)}
                    </span>
                  </div>
                ))
              ) : (
                <div className="flex justify-between text-sm text-success">
                  <span>Discount</span>
                  <span className="font-medium tabular-nums">
                    -{formatThb(receipt.discountTotalMinor ?? 0)}
                  </span>
                </div>
              )}

              <div className="mt-3 flex justify-between border-t border-border-warm pt-3 text-xl font-bold text-primary tabular-nums">
                <span>Net Total</span>
                <span>{formatThb(receipt.totalMinor)}</span>
              </div>
            </>
          ) : (
            <>
              <div className="flex justify-between tabular-nums">
                <span>Subtotal</span>
                <span>{formatThb(receipt.subtotalMinor)}</span>
              </div>

              <div className="mt-3 flex justify-between border-t border-border-warm pt-3 text-xl font-bold text-primary tabular-nums">
                <span>Total</span>
                <span>{formatThb(receipt.totalMinor)}</span>
              </div>
            </>
          )}

          <div className="flex justify-between pt-2 text-sm text-ink tabular-nums">
            <span>Cash Received</span>
            <span>{formatThb(receipt.payment.receivedMinor)}</span>
          </div>

          <div className="flex justify-between text-sm font-semibold text-success tabular-nums">
            <span>Change</span>
            <span>{formatThb(receipt.payment.changeMinor)}</span>
          </div>
        </div>

        <div className="mt-6 border-t border-border-warm pt-6">
          <div className="break-words text-center text-sm text-muted">
            <p>
              {receipt.storeSnapshot.receiptFooter ||
                "Thank you for shopping at Marvelle Cake"}
            </p>
          </div>
        </div>

        <div className="no-print mt-6 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs font-medium text-muted">
              Paper size:
            </span>
            {PAPER_SIZE_OPTIONS.map(({ value, label }) => {
              const active = paperSize === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handlePaperSizeChange(value)}
                  className={`min-h-10 cursor-pointer rounded-[10px] border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "border-primary bg-primary text-white"
                      : "border-border-warm bg-white text-ink hover:bg-surface-warm/50"
                  }`}>
                  {label}
                </button>
              );
            })}
          </div>

          {paperSize !== "A4" && (
            <p className="rounded-[10px] border border-warning/30 bg-warning-bg px-3 py-2 text-xs text-warning">
              Note: Physical thermal printer verification is pending (A4 is the
              store default).
            </p>
          )}

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => window.print()}
              className={primaryButton + " flex-1"}>
              <Printer size={16} aria-hidden />
              Print Receipt
            </button>

            <button
              type="button"
              onClick={onClose}
              className={secondaryButton + " flex-1"}>
              Close
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
