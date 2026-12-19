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
    <div className="print-overlay fixed inset-0 bg-black/50 flex items-center justify-center overflow-y-auto p-6 z-50">
      <div
        id="receipt"
        data-paper-size={paperSize}
        className={`bg-white rounded-xl shadow-xl w-full ${MODAL_WIDTH_BY_SIZE[paperSize]} my-10 max-h-[90vh] overflow-y-auto p-6 transition-[max-width] duration-150`}>
        <div className="text-center border-b pb-4 mb-5">
          <h2 className="text-3xl font-bold break-words">
            {receipt.storeSnapshot.storeName}
          </h2>

          {receipt.storeSnapshot.address && (
            <p className="text-gray-500 text-sm mt-1 break-words">
              {receipt.storeSnapshot.address}
            </p>
          )}

          {receipt.storeSnapshot.contact && (
            <p className="text-gray-500 text-sm break-words">
              {receipt.storeSnapshot.contact}
            </p>
          )}

          <p className="text-gray-400 text-sm mt-1">Transaction Receipt</p>

          {(isReprint || receipt.status === "VOIDED") && (
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
              {isReprint && (
                <p className="inline-block px-3 py-1 rounded border border-amber-400 bg-amber-50 text-amber-800 text-xs font-bold uppercase">
                  สำเนา (REPRINT)
                </p>
              )}

              {receipt.status === "VOIDED" && (
                <p className="inline-block px-3 py-1 rounded bg-red-100 text-red-700 text-xs font-bold uppercase">
                  VOIDED
                </p>
              )}
            </div>
          )}
        </div>

        <div className="space-y-1 text-sm">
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

        <hr className="my-5" />

        <div className="space-y-3">
          {receipt.items.map((item) => (
            <div key={item.id} className="receipt-item flex justify-between gap-4">
              <div className="min-w-0">
                <p className="font-medium break-words">{item.nameSnapshot}</p>

                {item.skuSnapshot && (
                  <p className="text-xs text-gray-400 break-words">
                    SKU: {item.skuSnapshot}
                  </p>
                )}

                <p className="text-sm text-gray-500">
                  {item.unitNameSnapshot && item.unitNameSnapshot !== "pcs"
                    ? `${item.qty} ${item.unitNameSnapshot} × ${formatThb(item.unitPriceMinor)}`
                    : `${item.qty} × ${formatThb(item.unitPriceMinor)}`}
                </p>
              </div>

              <p className="font-semibold shrink-0">
                {formatThb(item.lineTotalMinor)}
              </p>
            </div>
          ))}
        </div>

        <hr className="my-6" />

        <div className="space-y-2">
          <div className="flex justify-between">
            <span>Total Item</span>
            <span>{receipt.totalItems}</span>
          </div>

          {(receipt.discountTotalMinor ?? 0) > 0 ? (
            <>
              <div className="flex justify-between">
                <span>Gross Subtotal</span>
                <span>
                  {formatThb(receipt.grossTotalMinor ?? receipt.subtotalMinor)}
                </span>
              </div>

              {(receipt.discounts?.length ?? 0) > 0 ? (
                receipt.discounts!.map((discount) => (
                  <div
                    key={discount.id}
                    className="flex justify-between gap-4 text-sm text-green-700">
                    <span className="break-words">
                      {discount.promotionNameSnapshot}
                    </span>
                    <span className="shrink-0 font-medium">
                      -{formatThb(discount.discountMinor)}
                    </span>
                  </div>
                ))
              ) : (
                <div className="flex justify-between text-sm text-green-700">
                  <span>Discount</span>
                  <span className="font-medium">
                    -{formatThb(receipt.discountTotalMinor ?? 0)}
                  </span>
                </div>
              )}

              <div className="border-t pt-3 mt-3 flex justify-between text-2xl font-bold">
                <span>Net Total</span>
                <span>{formatThb(receipt.totalMinor)}</span>
              </div>
            </>
          ) : (
            <>
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{formatThb(receipt.subtotalMinor)}</span>
              </div>

              <div className="border-t pt-3 mt-3 flex justify-between text-2xl font-bold">
                <span>Total</span>
                <span>{formatThb(receipt.totalMinor)}</span>
              </div>
            </>
          )}

          <div className="flex justify-between text-sm text-gray-700 pt-2">
            <span>Cash Received</span>
            <span>{formatThb(receipt.payment.receivedMinor)}</span>
          </div>

          <div className="flex justify-between text-sm font-semibold text-green-700">
            <span>Change</span>
            <span>{formatThb(receipt.payment.changeMinor)}</span>
          </div>
        </div>

        <div className="border-t mt-6 pt-6">
          <div className="text-center text-sm text-gray-500 break-words">
            <p>
              {receipt.storeSnapshot.receiptFooter ||
                "Thank you for shopping at Marvelle Cake"}
            </p>
          </div>
        </div>

        <div className="mt-6 no-print space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-gray-500 mr-1">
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
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                    active
                      ? "bg-gray-900 text-white border-gray-900"
                      : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50"
                  }`}>
                  {label}
                </button>
              );
            })}
          </div>

          {paperSize !== "A4" && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              Note: Physical thermal printer verification is pending (A4 is the
              store default).
            </p>
          )}

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => window.print()}
              className="flex-1 bg-green-600 hover:bg-green-700 text-white py-3 rounded-lg font-semibold transition cursor-pointer">
              Print Receipt
            </button>

            <button
              type="button"
              onClick={onClose}
              className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-3 rounded-lg font-semibold transition cursor-pointer">
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
