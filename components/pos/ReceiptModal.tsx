"use client";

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
    <div className="print-overlay fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#30241F]/50 p-4 sm:p-6">
      <div
        id="receipt"
        data-paper-size={paperSize}
        className={`my-8 max-h-[90vh] w-full overflow-y-auto rounded-[16px] border border-[#E5DFD9] bg-white p-6 text-[#30241F] shadow-xl ${MODAL_WIDTH_BY_SIZE[paperSize]} transition-[max-width] duration-150`}>
        <div className="mb-5 border-b border-[#E5DFD9] pb-4 text-center">
          <h2 className="break-words text-3xl font-bold text-[#30241F]">
            {receipt.storeSnapshot.storeName}
          </h2>

          {receipt.storeSnapshot.address && (
            <p className="mt-1 break-words text-sm text-[#71665F]">
              {receipt.storeSnapshot.address}
            </p>
          )}

          {receipt.storeSnapshot.contact && (
            <p className="break-words text-sm text-[#71665F]">
              {receipt.storeSnapshot.contact}
            </p>
          )}

          <p className="mt-1 text-sm text-[#71665F]">Transaction Receipt</p>

          {(isReprint || receipt.status === "VOIDED") && (
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
              {isReprint && (
                <p className="inline-block rounded border border-[#99500F]/40 bg-[#FFF1DF] px-3 py-1 text-xs font-bold uppercase text-[#99500F]">
                  สำเนา (REPRINT)
                </p>
              )}

              {receipt.status === "VOIDED" && (
                <p className="inline-block rounded bg-[#FBE8E8] px-3 py-1 text-xs font-bold uppercase text-[#A32F35]">
                  VOIDED
                </p>
              )}
            </div>
          )}
        </div>

        <div className="space-y-1 text-sm text-[#30241F]">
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

        <hr className="my-5 border-[#E5DFD9]" />

        <div className="space-y-3">
          {receipt.items.map((item) => (
            <div key={item.id} className="receipt-item flex justify-between gap-4">
              <div className="min-w-0">
                <p className="break-words font-medium text-[#30241F]">
                  {item.nameSnapshot}
                </p>

                {item.skuSnapshot && (
                  <p className="break-words text-xs text-[#71665F]">
                    SKU: {item.skuSnapshot}
                  </p>
                )}

                <p className="text-sm text-[#71665F] tabular-nums">
                  {item.unitNameSnapshot && item.unitNameSnapshot !== "pcs"
                    ? `${item.qty} ${item.unitNameSnapshot} × ${formatThb(item.unitPriceMinor)}`
                    : `${item.qty} × ${formatThb(item.unitPriceMinor)}`}
                </p>
              </div>

              <p className="shrink-0 font-semibold text-[#30241F] tabular-nums">
                {formatThb(item.lineTotalMinor)}
              </p>
            </div>
          ))}
        </div>

        <hr className="my-6 border-[#E5DFD9]" />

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
                    className="flex justify-between gap-4 text-sm text-[#28632D]">
                    <span className="break-words">
                      {discount.promotionNameSnapshot}
                    </span>
                    <span className="shrink-0 font-medium tabular-nums">
                      -{formatThb(discount.discountMinor)}
                    </span>
                  </div>
                ))
              ) : (
                <div className="flex justify-between text-sm text-[#28632D]">
                  <span>Discount</span>
                  <span className="font-medium tabular-nums">
                    -{formatThb(receipt.discountTotalMinor ?? 0)}
                  </span>
                </div>
              )}

              <div className="mt-3 flex justify-between border-t border-[#E5DFD9] pt-3 text-2xl font-bold text-[#793E25] tabular-nums">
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

              <div className="mt-3 flex justify-between border-t border-[#E5DFD9] pt-3 text-2xl font-bold text-[#793E25] tabular-nums">
                <span>Total</span>
                <span>{formatThb(receipt.totalMinor)}</span>
              </div>
            </>
          )}

          <div className="flex justify-between pt-2 text-sm text-[#30241F] tabular-nums">
            <span>Cash Received</span>
            <span>{formatThb(receipt.payment.receivedMinor)}</span>
          </div>

          <div className="flex justify-between text-sm font-semibold text-[#28632D] tabular-nums">
            <span>Change</span>
            <span>{formatThb(receipt.payment.changeMinor)}</span>
          </div>
        </div>

        <div className="mt-6 border-t border-[#E5DFD9] pt-6">
          <div className="break-words text-center text-sm text-[#71665F]">
            <p>
              {receipt.storeSnapshot.receiptFooter ||
                "Thank you for shopping at Marvelle Cake"}
            </p>
          </div>
        </div>

        <div className="no-print mt-6 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs font-medium text-[#71665F]">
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
                  className={`min-h-[36px] cursor-pointer rounded-[10px] border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "border-[#793E25] bg-[#793E25] text-white"
                      : "border-[#E5DFD9] bg-white text-[#30241F] hover:bg-[#F0E0D4]/50"
                  }`}>
                  {label}
                </button>
              );
            })}
          </div>

          {paperSize !== "A4" && (
            <p className="rounded-[10px] border border-[#99500F]/30 bg-[#FFF1DF] px-3 py-2 text-xs text-[#99500F]">
              Note: Physical thermal printer verification is pending (A4 is the
              store default).
            </p>
          )}

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[48px] flex-1 cursor-pointer rounded-[12px] bg-[#28632D] py-3 font-semibold text-white transition-colors hover:bg-[#1E4C22]">
              Print Receipt
            </button>

            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] flex-1 cursor-pointer rounded-[12px] bg-[#793E25] py-3 font-semibold text-white transition-colors hover:bg-[#65321E]">
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
