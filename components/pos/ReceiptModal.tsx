"use client";

import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb } from "@/lib/currency";
import type { ReceiptDTO } from "@/modules/sales/service";

interface ReceiptModalProps {
  receipt: ReceiptDTO;
  onClose: () => void;
}

export default function ReceiptModal({ receipt, onClose }: ReceiptModalProps) {
  const formattedDate = new Date(receipt.createdAt).toLocaleString(
    DEFAULT_LOCALE,
    { timeZone: DEFAULT_TIMEZONE },
  );

  return (
    <div className="print-overlay fixed inset-0 bg-black/50 flex items-center justify-center overflow-y-auto p-6 z-50">
      <div
        id="receipt"
        className="bg-white rounded-xl shadow-xl w-full max-w-lg my-10 max-h-[90vh] overflow-y-auto p-6">
        <div className="text-center border-b pb-4 mb-5">
          <h2 className="text-3xl font-bold">
            {receipt.storeSnapshot.storeName}
          </h2>

          {receipt.storeSnapshot.address && (
            <p className="text-gray-500 text-sm mt-1">
              {receipt.storeSnapshot.address}
            </p>
          )}

          {receipt.storeSnapshot.contact && (
            <p className="text-gray-500 text-sm">
              {receipt.storeSnapshot.contact}
            </p>
          )}

          <p className="text-gray-400 text-sm mt-1">Transaction Receipt</p>

          {receipt.status === "VOIDED" && (
            <p className="mt-2 inline-block px-3 py-1 rounded bg-red-100 text-red-700 text-xs font-bold uppercase">
              VOIDED
            </p>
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
            <div key={item.id} className="flex justify-between gap-4">
              <div>
                <p className="font-medium">{item.nameSnapshot}</p>

                <p className="text-sm text-gray-500">
                  {item.qty} × {formatThb(item.unitPriceMinor)}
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

          <div className="flex justify-between">
            <span>Subtotal</span>
            <span>{formatThb(receipt.subtotalMinor)}</span>
          </div>

          <div className="border-t pt-3 mt-3 flex justify-between text-2xl font-bold">
            <span>Total</span>
            <span>{formatThb(receipt.totalMinor)}</span>
          </div>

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
          <div className="text-center text-sm text-gray-500">
            <p>
              {receipt.storeSnapshot.receiptFooter ||
                "Thank you for shopping at Marvelle Cake"}
            </p>
          </div>
        </div>

        <div className="flex gap-3 mt-6 no-print">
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
  );
}
