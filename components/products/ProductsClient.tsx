"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  DEFAULT_LOCALE,
  DEFAULT_TIMEZONE,
  formatThb,
  minorToBahtInput,
  parseBahtToMinor,
} from "@/lib/currency";
import {
  adjustStockAction,
  getInventoryMovementsAction,
} from "@/modules/inventory/actions";
import type { InventoryMovementDTO } from "@/modules/inventory/service";
import {
  createProductAction,
  setProductActiveAction,
  updateProductAction,
} from "@/modules/products/actions";
import type { ProductDTO, ProductListResult } from "@/modules/products/service";

interface ProductsClientProps {
  initialData: ProductListResult;
  initialSearch: string;
  initialActiveFilter: "all" | "active" | "inactive";
}

export default function ProductsClient({
  initialData,
  initialSearch,
  initialActiveFilter,
}: ProductsClientProps) {
  const router = useRouter();
  const [search, setSearch] = useState(initialSearch);
  const [activeFilter, setActiveFilter] = useState<"all" | "active" | "inactive">(
    initialActiveFilter,
  );
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  // Add / Edit Product modal state
  const [formMode, setFormMode] = useState<"closed" | "create" | "edit">("closed");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [priceBaht, setPriceBaht] = useState("");
  const [openingStock, setOpeningStock] = useState("0");

  // Stock adjustment & movement history modal state
  const [stockTarget, setStockTarget] = useState<ProductDTO | null>(null);
  const [deltaInput, setDeltaInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");
  const [movements, setMovements] = useState<InventoryMovementDTO[]>([]);
  const [loadingMovements, setLoadingMovements] = useState(false);

  const navigateWithQuery = (
    nextSearch: string,
    nextFilter: "all" | "active" | "inactive",
    nextPage: number,
  ) => {
    const params = new URLSearchParams();
    if (nextSearch.trim()) params.set("search", nextSearch.trim());
    if (nextFilter !== "all") params.set("status", nextFilter);
    if (nextPage > 1) params.set("page", String(nextPage));
    const qs = params.toString();
    router.push(qs ? `/products?${qs}` : "/products");
  };

  const openCreateModal = () => {
    setFeedback(null);
    setEditingId(null);
    setSku("");
    setName("");
    setCategory("");
    setPriceBaht("");
    setOpeningStock("0");
    setFormMode("create");
  };

  const openEditModal = (product: ProductDTO) => {
    setFeedback(null);
    setEditingId(product.id);
    setSku(product.sku);
    setName(product.name);
    setCategory(product.category);
    setPriceBaht(minorToBahtInput(product.priceMinor));
    setFormMode("edit");
  };

  const openStockModal = (product: ProductDTO) => {
    setFeedback(null);
    setStockTarget(product);
    setDeltaInput("");
    setReasonInput("");
    setMovements([]);
    setLoadingMovements(true);

    startTransition(async () => {
      const res = await getInventoryMovementsAction(product.id);
      setLoadingMovements(false);
      if (res.ok) {
        setMovements(res.data);
      }
    });
  };

  const handleSubmitProduct = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const priceMinor = parseBahtToMinor(priceBaht);
    if (priceMinor === null) {
      setFeedback({
        type: "error",
        text: "Please enter a valid THB price (e.g. 165 or 165.50).",
      });
      return;
    }

    startTransition(async () => {
      if (formMode === "create") {
        const parsedStock = Number.parseInt(openingStock, 10);
        if (!Number.isInteger(parsedStock) || parsedStock < 0) {
          setFeedback({
            type: "error",
            text: "Opening stock must be a non-negative whole number.",
          });
          return;
        }

        const res = await createProductAction({
          sku,
          name,
          category,
          priceMinor,
          openingStock: parsedStock,
        });

        if (!res.ok) {
          setFeedback({ type: "error", text: res.message });
          return;
        }

        setFormMode("closed");
        setFeedback({
          type: "success",
          text: `Created product "${res.data.name}" (${res.data.sku}).`,
        });
        router.refresh();
      } else if (formMode === "edit" && editingId) {
        const res = await updateProductAction({
          id: editingId,
          sku,
          name,
          category,
          priceMinor,
        });

        if (!res.ok) {
          setFeedback({ type: "error", text: res.message });
          return;
        }

        setFormMode("closed");
        setFeedback({
          type: "success",
          text: `Updated product "${res.data.name}" (${res.data.sku}).`,
        });
        router.refresh();
      }
    });
  };

  const handleToggleActive = (product: ProductDTO) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await setProductActiveAction({
        id: product.id,
        active: !product.active,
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

  const handleAdjustStock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockTarget) return;
    setFeedback(null);

    const delta = Number.parseInt(deltaInput, 10);
    if (!Number.isInteger(delta) || delta === 0) {
      setFeedback({
        type: "error",
        text: "Stock adjustment must be a non-zero whole number (e.g. 10 or -2).",
      });
      return;
    }

    startTransition(async () => {
      const res = await adjustStockAction({
        productId: stockTarget.id,
        delta,
        reason: reasonInput,
      });

      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }

      setStockTarget((prev) =>
        prev ? { ...prev, stockQty: res.data.stockQty } : null,
      );
      setMovements((prev) => [res.data.movement, ...prev]);
      setDeltaInput("");
      setReasonInput("");
      setFeedback({
        type: "success",
        text: `Adjusted stock for "${stockTarget.name}" (${delta > 0 ? `+${delta}` : delta}). New stock: ${res.data.stockQty}.`,
      });
      router.refresh();
    });
  };

  const formatTimestamp = (date: Date | string) =>
    new Date(date).toLocaleString(DEFAULT_LOCALE, {
      timeZone: DEFAULT_TIMEZONE,
    });

  return (
    <div className="p-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-5xl font-bold">Products</h1>
          <p className="text-gray-500 mt-2">Manage your bakery products</p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="bg-blue-600 text-white px-6 py-3 rounded-xl shadow-md hover:bg-blue-700 transition-colors cursor-pointer">
          + Add Product
        </button>
      </div>

      {feedback && (
        <div
          role="status"
          className={`mb-6 rounded-lg px-4 py-3 text-sm border ${
            feedback.type === "success"
              ? "bg-green-50 border-green-200 text-green-800"
              : "bg-red-50 border-red-200 text-red-700"
          }`}>
          {feedback.text}
        </div>
      )}

      {/* Statistics */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        <div className="bg-white rounded-xl shadow p-6 hover:shadow-lg transition-shadow">
          <p className="text-gray-500">Total Products</p>
          <h2 className="text-4xl font-bold mt-2">
            {initialData.stats.totalProducts}
          </h2>
          <p className="text-xs text-gray-400 mt-1">
            {initialData.stats.activeProducts} active
          </p>
        </div>

        <div className="bg-white rounded-xl shadow p-6 hover:shadow-lg transition-shadow">
          <p className="text-gray-500">Total Stock</p>
          <h2 className="text-4xl font-bold mt-2">
            {initialData.stats.totalStock}
          </h2>
        </div>

        <div className="bg-white rounded-xl shadow p-6 hover:shadow-lg transition-shadow">
          <p className="text-gray-500">Categories</p>
          <h2 className="text-4xl font-bold mt-2">
            {initialData.stats.categoriesCount}
          </h2>
        </div>
      </div>

      {/* Search & Filter */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          navigateWithQuery(search, activeFilter, 1);
        }}
        className="bg-white rounded-xl shadow p-5 mb-8 flex flex-col md:flex-row gap-3">
        <input
          type="text"
          placeholder="Search by product name, SKU, or category..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="flex-1 border border-gray-300 rounded-lg p-3 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />

        <select
          value={activeFilter}
          onChange={(e) => {
            const next = e.target.value as "all" | "active" | "inactive";
            setActiveFilter(next);
            navigateWithQuery(search, next, 1);
          }}
          className="border border-gray-300 rounded-lg px-4 py-3 bg-white">
          <option value="all">All Status</option>
          <option value="active">Active Only</option>
          <option value="inactive">Inactive Only</option>
        </select>

        <button
          type="submit"
          disabled={isPending}
          className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-3 rounded-lg font-medium cursor-pointer">
          Search
        </button>
      </form>

      {/* Product Table */}
      <div className="bg-white rounded-xl shadow overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b">
                <th className="text-left p-5">SKU</th>
                <th className="text-left p-5">Name</th>
                <th className="text-left p-5">Category</th>
                <th className="text-left p-5">Price (THB)</th>
                <th className="text-left p-5">Stock</th>
                <th className="text-left p-5">Status</th>
                <th className="text-left p-5">Action</th>
              </tr>
            </thead>

            <tbody>
              {initialData.items.map((product) => (
                <tr
                  key={product.id}
                  className="border-b hover:bg-gray-50 transition-colors">
                  <td className="p-5 font-mono text-sm text-gray-600">
                    {product.sku}
                  </td>

                  <td className="p-5 font-medium">{product.name}</td>

                  <td className="p-5">{product.category}</td>

                  <td className="p-5">{formatThb(product.priceMinor)}</td>

                  <td
                    className={`p-5 font-medium ${
                      product.stockQty <= 5 ? "text-red-600" : "text-green-600"
                    }`}>
                    {product.stockQty}
                  </td>

                  <td className="p-5">
                    <span
                      className={`inline-block px-2.5 py-0.5 rounded text-xs font-semibold ${
                        product.active
                          ? "bg-green-100 text-green-800"
                          : "bg-gray-200 text-gray-600"
                      }`}>
                      {product.active ? "Active" : "Inactive"}
                    </span>
                  </td>

                  <td className="p-5">
                    <div className="flex flex-wrap gap-3 text-sm">
                      <button
                        type="button"
                        onClick={() => openEditModal(product)}
                        className="text-blue-600 hover:underline cursor-pointer">
                        Edit
                      </button>

                      <button
                        type="button"
                        onClick={() => openStockModal(product)}
                        className="text-emerald-700 hover:underline cursor-pointer">
                        Stock
                      </button>

                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleToggleActive(product)}
                        className="text-red-600 hover:underline cursor-pointer disabled:opacity-50">
                        {product.active ? "Deactivate" : "Activate"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {initialData.items.length === 0 && (
          <div className="p-10 text-center text-gray-500">
            No products found. Click &ldquo;+ Add Product&rdquo; to add your
            first product.
          </div>
        )}

        {/* Pagination */}
        {initialData.totalPages > 1 && (
          <div className="flex items-center justify-between px-5 py-4 border-t text-sm text-gray-600">
            <span>
              Page {initialData.page} of {initialData.totalPages} (
              {initialData.totalCount} items)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={initialData.page <= 1}
                onClick={() =>
                  navigateWithQuery(search, activeFilter, initialData.page - 1)
                }
                className="px-3 py-1.5 border rounded-lg disabled:opacity-40 cursor-pointer">
                Previous
              </button>
              <button
                type="button"
                disabled={initialData.page >= initialData.totalPages}
                onClick={() =>
                  navigateWithQuery(search, activeFilter, initialData.page + 1)
                }
                className="px-3 py-1.5 border rounded-lg disabled:opacity-40 cursor-pointer">
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Product Modal */}
      {formMode !== "closed" && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6">
            <h2 className="text-2xl font-bold mb-4">
              {formMode === "create" ? "Add Product" : "Edit Product"}
            </h2>

            <form onSubmit={handleSubmitProduct} className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1">SKU</label>
                <input
                  type="text"
                  required
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  disabled={isPending}
                  placeholder="e.g. MC-001"
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={isPending}
                  placeholder="e.g. Chiffon Cake Pandan"
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Category
                </label>
                <input
                  type="text"
                  required
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  disabled={isPending}
                  placeholder="e.g. Cake"
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Price (THB ฿)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={priceBaht}
                  onChange={(e) => setPriceBaht(e.target.value)}
                  disabled={isPending}
                  placeholder="e.g. 165.00"
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>

              {formMode === "create" && (
                <div>
                  <label className="block text-sm font-medium mb-1">
                    Opening Stock
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={openingStock}
                    onChange={(e) => setOpeningStock(e.target.value)}
                    disabled={isPending}
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
              )}

              {formMode === "edit" && (
                <p className="text-xs text-gray-500">
                  Stock quantity cannot be edited directly here. Use the
                  &ldquo;Stock&rdquo; action to record audited stock movements.
                </p>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setFormMode("closed")}
                  className="px-4 py-2 rounded-lg border cursor-pointer">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium cursor-pointer disabled:opacity-50">
                  {isPending ? "Saving..." : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock Adjustment & Movement History Modal */}
      {stockTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-start justify-between mb-4">
              <div>
                <h2 className="text-2xl font-bold">Stock Adjustment</h2>
                <p className="text-sm text-gray-500">
                  {stockTarget.name} ({stockTarget.sku}) — Current Stock:{" "}
                  <strong>{stockTarget.stockQty}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStockTarget(null)}
                className="text-gray-500 hover:text-black cursor-pointer">
                ✕
              </button>
            </div>

            <form
              onSubmit={handleAdjustStock}
              className="space-y-3 border-b pb-5 mb-5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">
                    Delta (+/-)
                  </label>
                  <input
                    type="number"
                    step={1}
                    required
                    value={deltaInput}
                    onChange={(e) => setDeltaInput(e.target.value)}
                    disabled={isPending}
                    placeholder="e.g. 10 or -2"
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium mb-1">
                    Reason
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={reasonInput}
                    onChange={(e) => setReasonInput(e.target.value)}
                    disabled={isPending}
                    placeholder="e.g. Morning restock / Damaged"
                    className="w-full border rounded-lg px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isPending}
                className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg text-sm font-medium cursor-pointer disabled:opacity-50">
                {isPending ? "Recording..." : "Record Stock Movement"}
              </button>
            </form>

            <div>
              <h3 className="font-semibold mb-3">Recent Movements</h3>
              {loadingMovements ? (
                <p className="text-sm text-gray-500">Loading history...</p>
              ) : movements.length === 0 ? (
                <p className="text-sm text-gray-500">
                  No stock movements recorded yet.
                </p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {movements.map((mv) => (
                    <li
                      key={mv.id}
                      className="flex items-center justify-between border rounded-lg px-3 py-2">
                      <div>
                        <p className="font-medium">{mv.reason}</p>
                        <p className="text-xs text-gray-500">
                          by {mv.actorUsername} ·{" "}
                          {formatTimestamp(mv.createdAt)}
                        </p>
                      </div>
                      <span
                        className={`font-bold ${
                          mv.delta > 0 ? "text-green-600" : "text-red-600"
                        }`}>
                        {mv.delta > 0 ? `+${mv.delta}` : mv.delta}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
