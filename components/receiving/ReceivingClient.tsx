"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  DEFAULT_LOCALE,
  DEFAULT_TIMEZONE,
  formatThb,
  parseBahtToMinor,
} from "@/lib/currency";
import {
  cancelStockReceiptAction,
  createStockReceiptDraftAction,
  createSupplierAction,
  postStockReceiptAction,
  setSupplierActiveAction,
} from "@/modules/suppliers/actions";
import type {
  LowStockProductDTO,
  StockReceiptDTO,
  SupplierDTO,
} from "@/modules/suppliers/service";

interface ProductOption {
  id: string;
  sku: string;
  name: string;
  category: string;
  priceMinor: number;
  stockQty: number;
}

interface ReceivingClientProps {
  suppliers: SupplierDTO[];
  receipts: StockReceiptDTO[];
  lowStockProducts: LowStockProductDTO[];
  products: ProductOption[];
}

interface DraftLine {
  key: string;
  productId: string;
  qty: string;
  unitCostBaht: string;
}

function makeLine(key: string): DraftLine {
  return { key, productId: "", qty: "1", unitCostBaht: "" };
}

function formatTimestamp(date: string | null): string {
  if (!date) return "—";
  return new Date(date).toLocaleString(DEFAULT_LOCALE, {
    timeZone: DEFAULT_TIMEZONE,
  });
}

function statusBadgeClass(status: StockReceiptDTO["status"]): string {
  if (status === "RECEIVED") {
    return "bg-green-100 text-green-800";
  }
  if (status === "CANCELLED") {
    return "bg-gray-200 text-gray-600";
  }
  return "bg-amber-100 text-amber-800";
}

export default function ReceivingClient({
  suppliers,
  receipts,
  lowStockProducts,
  products,
}: ReceivingClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Draft receipt form state
  const requestIdRef = useRef<string | null>(null);
  const lineCounterRef = useRef(1);
  const [receiptNo, setReceiptNo] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [receiptNote, setReceiptNote] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([makeLine("line-1")]);

  // Add supplier form state
  const [supplierName, setSupplierName] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [supplierNote, setSupplierNote] = useState("");

  const activeSuppliers = suppliers.filter((s) => s.active);
  const draftCount = receipts.filter((r) => r.status === "DRAFT").length;

  const updateLine = (
    key: string,
    field: "productId" | "qty" | "unitCostBaht",
    value: string,
  ) => {
    setLines((prev) =>
      prev.map((line) => (line.key === key ? { ...line, [field]: value } : line)),
    );
  };

  const addLine = () => {
    lineCounterRef.current += 1;
    setLines((prev) => [...prev, makeLine(`line-${lineCounterRef.current}`)]);
  };

  const removeLine = (key: string) => {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));
  };

  const handleCreateDraft = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const trimmedReceiptNo = receiptNo.trim();
    if (!trimmedReceiptNo) {
      setFeedback({ type: "error", text: "Receipt No is required." });
      return;
    }

    const parsedItems: {
      productId: string;
      qty: number;
      unitCostMinor?: number;
    }[] = [];

    for (const line of lines) {
      if (!line.productId) {
        setFeedback({
          type: "error",
          text: "Please select a product for every line item.",
        });
        return;
      }

      const qty = Number.parseInt(line.qty, 10);
      if (!Number.isInteger(qty) || qty <= 0) {
        setFeedback({
          type: "error",
          text: "Line item quantity must be a positive whole number.",
        });
        return;
      }

      const trimmedCost = line.unitCostBaht.trim();
      let unitCostMinor: number | undefined;
      if (trimmedCost !== "") {
        const parsedCost = parseBahtToMinor(trimmedCost);
        if (parsedCost === null) {
          setFeedback({
            type: "error",
            text: "Unit cost must be a valid THB amount (e.g. 45 or 45.50).",
          });
          return;
        }
        unitCostMinor = parsedCost;
      }

      parsedItems.push({
        productId: line.productId,
        qty,
        ...(unitCostMinor !== undefined ? { unitCostMinor } : {}),
      });
    }

    if (!requestIdRef.current) {
      requestIdRef.current = crypto.randomUUID();
    }
    const requestId = requestIdRef.current;

    startTransition(async () => {
      const res = await createStockReceiptDraftAction({
        requestId,
        receiptNo: trimmedReceiptNo,
        ...(supplierId ? { supplierId } : {}),
        ...(receiptNote.trim() ? { note: receiptNote.trim() } : {}),
        items: parsedItems,
      });

      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }

      requestIdRef.current = null;
      lineCounterRef.current += 1;
      setReceiptNo("");
      setSupplierId("");
      setReceiptNote("");
      setLines([makeLine(`line-${lineCounterRef.current}`)]);
      setFeedback({
        type: "success",
        text: `Created draft stock receipt "${res.data.receiptNo}".`,
      });
      router.refresh();
    });
  };

  const handlePostReceipt = (receipt: StockReceiptDTO) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await postStockReceiptAction(receipt.id);
      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }
      setFeedback({
        type: "success",
        text: `Posted stock receipt "${res.data.receiptNo}". Inventory has been updated.`,
      });
      router.refresh();
    });
  };

  const handleCancelDraft = (receipt: StockReceiptDTO) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await cancelStockReceiptAction(receipt.id);
      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }
      setFeedback({
        type: "success",
        text: `Cancelled draft stock receipt "${res.data.receiptNo}".`,
      });
      router.refresh();
    });
  };

  const handleCreateSupplier = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const trimmedName = supplierName.trim();
    if (!trimmedName) {
      setFeedback({ type: "error", text: "Supplier name is required." });
      return;
    }

    startTransition(async () => {
      const res = await createSupplierAction({
        name: trimmedName,
        ...(contactName.trim() ? { contactName: contactName.trim() } : {}),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(supplierNote.trim() ? { note: supplierNote.trim() } : {}),
      });

      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }

      setSupplierName("");
      setContactName("");
      setPhone("");
      setSupplierNote("");
      setFeedback({
        type: "success",
        text: `Added supplier "${res.data.name}".`,
      });
      router.refresh();
    });
  };

  const handleToggleSupplierActive = (supplier: SupplierDTO) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await setSupplierActiveAction({
        id: supplier.id,
        active: !supplier.active,
      });
      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }
      setFeedback({
        type: "success",
        text: `${res.data.name} is now ${res.data.active ? "active" : "inactive"}.`,
      });
      router.refresh();
    });
  };

  return (
    <div className="p-8 space-y-8">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-5xl font-bold">Receiving</h1>
          <p className="text-gray-500 mt-2">
            Manage suppliers, low-stock reorders, and stock receipts
          </p>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-lg px-4 py-3 text-sm border ${
            feedback.type === "success"
              ? "bg-green-50 border-green-200 text-green-800"
              : "bg-red-50 border-red-200 text-red-700"
          }`}>
          {feedback.text}
        </div>
      )}

      {/* Summary Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl shadow p-6 hover:shadow-lg transition-shadow">
          <p className="text-gray-500">Low-Stock Items</p>
          <h2 className="text-4xl font-bold mt-2 text-red-600">
            {lowStockProducts.length}
          </h2>
          <p className="text-xs text-gray-400 mt-1">Stock &le; 5 units</p>
        </div>

        <div className="bg-white rounded-xl shadow p-6 hover:shadow-lg transition-shadow">
          <p className="text-gray-500">Draft Receipts</p>
          <h2 className="text-4xl font-bold mt-2 text-amber-600">
            {draftCount}
          </h2>
          <p className="text-xs text-gray-400 mt-1">
            {receipts.length} total receipts
          </p>
        </div>

        <div className="bg-white rounded-xl shadow p-6 hover:shadow-lg transition-shadow">
          <p className="text-gray-500">Active Suppliers</p>
          <h2 className="text-4xl font-bold mt-2">{activeSuppliers.length}</h2>
          <p className="text-xs text-gray-400 mt-1">
            {suppliers.length} total suppliers
          </p>
        </div>
      </div>

      {/* 1. Low-Stock Reorder List */}
      <section className="bg-white rounded-xl shadow overflow-hidden">
        <div className="p-6 border-b">
          <h2 className="text-2xl font-bold">Low-Stock Reorder List</h2>
          <p className="text-sm text-gray-500 mt-1">
            Active products with stock quantity at or below 5 units
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b">
                <th className="text-left p-5">SKU</th>
                <th className="text-left p-5">Name</th>
                <th className="text-left p-5">Category</th>
                <th className="text-left p-5">Current Stock</th>
                <th className="text-left p-5">Retail Price</th>
              </tr>
            </thead>
            <tbody>
              {lowStockProducts.map((item) => (
                <tr
                  key={item.id}
                  className="border-b hover:bg-gray-50 transition-colors">
                  <td className="p-5 font-mono text-sm text-gray-600">
                    {item.sku}
                  </td>
                  <td className="p-5 font-medium">{item.name}</td>
                  <td className="p-5">{item.category}</td>
                  <td className="p-5 font-bold text-red-600">{item.stockQty}</td>
                  <td className="p-5">{formatThb(item.priceMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {lowStockProducts.length === 0 && (
          <div className="p-8 text-center text-gray-500">
            All active products are sufficiently stocked (above 5 units).
          </div>
        )}
      </section>

      {/* 2. Create Draft Stock Receipt */}
      <section className="bg-white rounded-xl shadow p-6">
        <div className="mb-5">
          <h2 className="text-2xl font-bold">Create Draft Stock Receipt</h2>
          <p className="text-sm text-gray-500 mt-1">
            Drafts do not affect inventory until posted. Recorded unit cost is
            for reference only and never overwrites retail price.
          </p>
        </div>

        <form onSubmit={handleCreateDraft} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="receipt-no"
                className="block text-sm font-medium mb-1">
                Receipt No
              </label>
              <input
                id="receipt-no"
                type="text"
                required
                value={receiptNo}
                onChange={(e) => setReceiptNo(e.target.value)}
                disabled={isPending}
                placeholder="e.g. RCV-2026-001"
                className="w-full border border-gray-300 rounded-lg px-3 py-2"
              />
            </div>

            <div>
              <label
                htmlFor="receipt-supplier"
                className="block text-sm font-medium mb-1">
                Supplier (optional)
              </label>
              <select
                id="receipt-supplier"
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                disabled={isPending}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 bg-white">
                <option value="">No supplier selected</option>
                {activeSuppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="receipt-note"
                className="block text-sm font-medium mb-1">
                Note (optional)
              </label>
              <input
                id="receipt-note"
                type="text"
                value={receiptNote}
                onChange={(e) => setReceiptNote(e.target.value)}
                disabled={isPending}
                placeholder="e.g. Morning delivery"
                className="w-full border border-gray-300 rounded-lg px-3 py-2"
              />
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">Line Items</h3>
              <button
                type="button"
                onClick={addLine}
                disabled={isPending}
                className="text-sm text-blue-600 hover:underline cursor-pointer disabled:opacity-50">
                + Add Line Item
              </button>
            </div>

            {lines.map((line, idx) => (
              <div
                key={line.key}
                className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end border rounded-lg p-3">
                <div className="md:col-span-6">
                  <label
                    htmlFor={`line-product-${line.key}`}
                    className="block text-xs font-medium mb-1">
                    Product #{idx + 1}
                  </label>
                  <select
                    id={`line-product-${line.key}`}
                    required
                    value={line.productId}
                    onChange={(e) =>
                      updateLine(line.key, "productId", e.target.value)
                    }
                    disabled={isPending}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 bg-white text-sm">
                    <option value="">Select product...</option>
                    {products.map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.sku} — {product.name} (stock: {product.stockQty})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label
                    htmlFor={`line-qty-${line.key}`}
                    className="block text-xs font-medium mb-1">
                    Qty
                  </label>
                  <input
                    id={`line-qty-${line.key}`}
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={line.qty}
                    onChange={(e) => updateLine(line.key, "qty", e.target.value)}
                    disabled={isPending}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>

                <div className="md:col-span-3">
                  <label
                    htmlFor={`line-cost-${line.key}`}
                    className="block text-xs font-medium mb-1">
                    Unit Cost (THB ฿, optional)
                  </label>
                  <input
                    id={`line-cost-${line.key}`}
                    type="text"
                    inputMode="decimal"
                    value={line.unitCostBaht}
                    onChange={(e) =>
                      updateLine(line.key, "unitCostBaht", e.target.value)
                    }
                    disabled={isPending}
                    placeholder="Never overwrites retail price"
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>

                <div className="md:col-span-1 flex justify-end">
                  <button
                    type="button"
                    disabled={isPending || lines.length === 1}
                    onClick={() => removeLine(line.key)}
                    className="text-sm text-red-600 hover:underline px-2 py-2 cursor-pointer disabled:opacity-30">
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isPending}
              className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-2.5 rounded-lg font-medium shadow-sm cursor-pointer disabled:opacity-50">
              {isPending ? "Creating..." : "Create Draft"}
            </button>
          </div>
        </form>
      </section>

      {/* 3. Stock Receipt History */}
      <section className="bg-white rounded-xl shadow overflow-hidden">
        <div className="p-6 border-b">
          <h2 className="text-2xl font-bold">Stock Receipt History</h2>
          <p className="text-sm text-gray-500 mt-1">
            Posted and cancelled receipts are read-only and immutable
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b">
                <th className="text-left p-5">Receipt No</th>
                <th className="text-left p-5">Supplier</th>
                <th className="text-left p-5">Status</th>
                <th className="text-left p-5">Items</th>
                <th className="text-left p-5">Created / Posted (BKK)</th>
                <th className="text-left p-5">Action</th>
              </tr>
            </thead>
            <tbody>
              {receipts.map((receipt) => (
                <tr
                  key={receipt.id}
                  className="border-b hover:bg-gray-50 transition-colors">
                  <td className="p-5 font-mono text-sm font-medium">
                    {receipt.receiptNo}
                    {receipt.note && (
                      <p className="font-sans text-xs text-gray-500 mt-1">
                        {receipt.note}
                      </p>
                    )}
                  </td>
                  <td className="p-5">
                    {receipt.supplierNameSnapshot || "—"}
                  </td>
                  <td className="p-5">
                    <span
                      className={`inline-block px-2.5 py-0.5 rounded text-xs font-semibold ${statusBadgeClass(
                        receipt.status,
                      )}`}>
                      {receipt.status}
                    </span>
                  </td>
                  <td className="p-5 text-sm">
                    <ul className="space-y-1">
                      {receipt.items.map((item) => (
                        <li key={item.id}>
                          <span className="font-medium">
                            {item.nameSnapshot}
                          </span>{" "}
                          <span className="text-gray-500 font-mono text-xs">
                            ({item.skuSnapshot})
                          </span>{" "}
                          &times; {item.qty}
                          {item.unitCostMinor !== null && (
                            <span className="text-gray-500 text-xs">
                              {" "}
                              @ {formatThb(item.unitCostMinor)}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td className="p-5 text-sm text-gray-600">
                    <div>Created: {formatTimestamp(receipt.createdAt)}</div>
                    {receipt.postedAt && (
                      <div className="text-green-700">
                        Posted: {formatTimestamp(receipt.postedAt)}
                      </div>
                    )}
                    {receipt.cancelledAt && (
                      <div className="text-gray-500">
                        Cancelled: {formatTimestamp(receipt.cancelledAt)}
                      </div>
                    )}
                  </td>
                  <td className="p-5">
                    {receipt.status === "DRAFT" ? (
                      <div className="flex flex-wrap gap-3 text-sm">
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handlePostReceipt(receipt)}
                          className="text-emerald-700 hover:underline font-medium cursor-pointer disabled:opacity-50">
                          Post Receipt
                        </button>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleCancelDraft(receipt)}
                          className="text-red-600 hover:underline cursor-pointer disabled:opacity-50">
                          Cancel Draft
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-gray-400">Read-only</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {receipts.length === 0 && (
          <div className="p-8 text-center text-gray-500">
            No stock receipts yet. Create a draft receipt above.
          </div>
        )}
      </section>

      {/* 4. Supplier Directory */}
      <section className="bg-white rounded-xl shadow overflow-hidden">
        <div className="p-6 border-b">
          <h2 className="text-2xl font-bold">Supplier Directory</h2>
          <p className="text-sm text-gray-500 mt-1">
            Add suppliers and manage their active status
          </p>
        </div>

        <form
          onSubmit={handleCreateSupplier}
          className="p-6 border-b bg-gray-50 grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
          <div>
            <label
              htmlFor="supplier-name"
              className="block text-xs font-medium mb-1">
              Name
            </label>
            <input
              id="supplier-name"
              type="text"
              required
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
              disabled={isPending}
              placeholder="e.g. Siam Flour Co."
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
            />
          </div>

          <div>
            <label
              htmlFor="supplier-contact"
              className="block text-xs font-medium mb-1">
              Contact Name
            </label>
            <input
              id="supplier-contact"
              type="text"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              disabled={isPending}
              placeholder="Optional"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
            />
          </div>

          <div>
            <label
              htmlFor="supplier-phone"
              className="block text-xs font-medium mb-1">
              Phone
            </label>
            <input
              id="supplier-phone"
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              disabled={isPending}
              placeholder="Optional"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
            />
          </div>

          <div>
            <label
              htmlFor="supplier-note"
              className="block text-xs font-medium mb-1">
              Note
            </label>
            <input
              id="supplier-note"
              type="text"
              value={supplierNote}
              onChange={(e) => setSupplierNote(e.target.value)}
              disabled={isPending}
              placeholder="Optional"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
            />
          </div>

          <button
            type="submit"
            disabled={isPending}
            className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium cursor-pointer disabled:opacity-50">
            {isPending ? "Adding..." : "+ Add Supplier"}
          </button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b">
                <th className="text-left p-5">Name</th>
                <th className="text-left p-5">Contact</th>
                <th className="text-left p-5">Phone</th>
                <th className="text-left p-5">Note</th>
                <th className="text-left p-5">Status</th>
                <th className="text-left p-5">Action</th>
              </tr>
            </thead>
            <tbody>
              {suppliers.map((supplier) => (
                <tr
                  key={supplier.id}
                  className="border-b hover:bg-gray-50 transition-colors">
                  <td className="p-5 font-medium">{supplier.name}</td>
                  <td className="p-5 text-sm">{supplier.contactName || "—"}</td>
                  <td className="p-5 text-sm">{supplier.phone || "—"}</td>
                  <td className="p-5 text-sm text-gray-600">
                    {supplier.note || "—"}
                  </td>
                  <td className="p-5">
                    <span
                      className={`inline-block px-2.5 py-0.5 rounded text-xs font-semibold ${
                        supplier.active
                          ? "bg-green-100 text-green-800"
                          : "bg-gray-200 text-gray-600"
                      }`}>
                      {supplier.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="p-5">
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleToggleSupplierActive(supplier)}
                      className="text-sm text-blue-600 hover:underline cursor-pointer disabled:opacity-50">
                      {supplier.active ? "Deactivate" : "Activate"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {suppliers.length === 0 && (
          <div className="p-8 text-center text-gray-500">
            No suppliers added yet. Add your first supplier above.
          </div>
        )}
      </section>
    </div>
  );
}
