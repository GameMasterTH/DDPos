"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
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
  createConversionRuleAction,
  executeStockConversionAction,
  getInventoryMovementsAction,
  setConversionRuleActiveAction,
} from "@/modules/inventory/actions";
import type {
  ConversionRuleDTO,
  StockConversionDTO,
} from "@/modules/inventory/conversion";
import type { InventoryMovementDTO } from "@/modules/inventory/service";
import {
  createProductAction,
  setProductActiveAction,
  updateProductAction,
} from "@/modules/products/actions";
import type { ProductDTO, ProductListResult } from "@/modules/products/service";

import CategoriesPanel from "./CategoriesPanel";
import type { CategoryDTO } from "@/modules/categories/service";

interface ProductsClientProps {
  categories: CategoryDTO[];
  initialData: ProductListResult;
  initialSearch: string;
  initialActiveFilter: "all" | "active" | "inactive";
  conversionRules: ConversionRuleDTO[];
  stockConversions: StockConversionDTO[];
  allActiveProducts: ProductDTO[];
}

export default function ProductsClient({
  initialData,
  categories,
  initialSearch,
  initialActiveFilter,
  conversionRules,
  stockConversions,
  allActiveProducts,
}: ProductsClientProps) {
  const router = useRouter();
  const [search, setSearch] = useState(initialSearch);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [activeFilter, setActiveFilter] = useState<"all" | "active" | "inactive">(
    initialActiveFilter,
  );
  useEffect(() => {
    function restoreSearchFromUrl() {
      clearTimeout(searchTimer.current);
      const params = new URLSearchParams(window.location.search);
      setSearch(params.get("search") ?? "");
      const status = params.get("status");
      setActiveFilter(status === "active" || status === "inactive" ? status : "all");
    }

    window.addEventListener("popstate", restoreSearchFromUrl);
    return () => {
      window.removeEventListener("popstate", restoreSearchFromUrl);
      clearTimeout(searchTimer.current);
    };
  }, []);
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
  const [categoryId, setCategoryId] = useState("");
  const [tab, setTab] = useState("products");
  const [categoryForm, setCategoryForm] = useState<"create" | CategoryDTO | null>(null);
  const categoryOptions = categories.filter(item => item.active || item.id === (formMode === "edit" ? initialData.items.find(item => item.id === editingId)?.categoryId : undefined));
  const [priceBaht, setPriceBaht] = useState("");
  const [openingStock, setOpeningStock] = useState("0");
  const [unitName, setUnitName] = useState("pcs");
  const [variantGroup, setVariantGroup] = useState("");
  const [lowStockThreshold, setLowStockThreshold] = useState("5");

  // Stock adjustment & movement history modal state
  const [stockTarget, setStockTarget] = useState<ProductDTO | null>(null);
  const [deltaInput, setDeltaInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");
  const [movements, setMovements] = useState<InventoryMovementDTO[]>([]);
  const [loadingMovements, setLoadingMovements] = useState(false);

  // Stock conversion rule & execution state
  const [convSourceProductId, setConvSourceProductId] = useState("");
  const [convTargetProductId, setConvTargetProductId] = useState("");
  const [convOutputQty, setConvOutputQty] = useState("1");
  const [execRuleId, setExecRuleId] = useState("");
  const [execSourceQty, setExecSourceQty] = useState("1");
  const [execReason, setExecReason] = useState("");
  const conversionRequestIdRef = useRef<string | null>(null);

  const productsById = useMemo(() => {
    const map = new Map<string, ProductDTO>();
    for (const p of initialData.items) {
      map.set(p.id, p);
    }
    for (const p of allActiveProducts) {
      map.set(p.id, p);
    }
    return map;
  }, [initialData.items, allActiveProducts]);

  const activeConversionRules = useMemo(
    () => conversionRules.filter((rule) => rule.active),
    [conversionRules],
  );

  const formatProductLabel = (productId: string) => {
    const p = productsById.get(productId);
    if (!p) return productId;
    return `${p.sku} — ${p.name} (${p.unitName})`;
  };

  const resetConversionRequestId = () => {
    conversionRequestIdRef.current = null;
  };

  const navigateWithQuery = (
    nextSearch: string,
    nextFilter: "all" | "active" | "inactive",
    nextPage: number,
  ) => {
    clearTimeout(searchTimer.current);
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
    setCategoryId("");
    setPriceBaht("");
    setOpeningStock("0");
    setUnitName("pcs");
    setVariantGroup("");
    setLowStockThreshold("5");
    setFormMode("create");
  };

  const openEditModal = (product: ProductDTO) => {
    setFeedback(null);
    setEditingId(product.id);
    setSku(product.sku);
    setName(product.name);
    setCategoryId(product.categoryId);
    setPriceBaht(minorToBahtInput(product.priceMinor));
    setUnitName(product.unitName);
    setVariantGroup(product.variantGroup ?? "");
    setLowStockThreshold(String(product.lowStockThreshold));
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

    const parsedThreshold = Number.parseInt(lowStockThreshold, 10);
    if (!Number.isInteger(parsedThreshold) || parsedThreshold < 0) {
      setFeedback({
        type: "error",
        text: "Low stock threshold must be a non-negative whole number.",
      });
      return;
    }

    const normalizedUnitName = unitName.trim() || "pcs";
    const normalizedVariantGroup = variantGroup.trim() || null;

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
          categoryId,
          priceMinor,
          openingStock: parsedStock,
          unitName: normalizedUnitName,
          variantGroup: normalizedVariantGroup,
          lowStockThreshold: parsedThreshold,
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
          categoryId,
          priceMinor,
          unitName: normalizedUnitName,
          variantGroup: normalizedVariantGroup,
          lowStockThreshold: parsedThreshold,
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

  const handleCreateConversionRule = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!convSourceProductId || !convTargetProductId) {
      setFeedback({
        type: "error",
        text: "Please select both a source product and a target product.",
      });
      return;
    }

    if (convSourceProductId === convTargetProductId) {
      setFeedback({
        type: "error",
        text: "Source and target products must be different.",
      });
      return;
    }

    const outputQtyPerSource = Number.parseInt(convOutputQty, 10);
    if (!Number.isInteger(outputQtyPerSource) || outputQtyPerSource < 1) {
      setFeedback({
        type: "error",
        text: "Output qty per 1 source must be a positive whole number.",
      });
      return;
    }

    startTransition(async () => {
      const res = await createConversionRuleAction({
        sourceProductId: convSourceProductId,
        targetProductId: convTargetProductId,
        outputQtyPerSource,
      });

      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }

      setConvSourceProductId("");
      setConvTargetProductId("");
      setConvOutputQty("1");
      setFeedback({
        type: "success",
        text: "Created stock conversion rule.",
      });
      router.refresh();
    });
  };

  const handleToggleRuleActive = (rule: ConversionRuleDTO) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await setConversionRuleActiveAction({
        id: rule.id,
        active: !rule.active,
      });

      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }

      setFeedback({
        type: "success",
        text: `Conversion rule is now ${res.data.active ? "active" : "inactive"}.`,
      });
      router.refresh();
    });
  };

  const handleExecuteConversion = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!execRuleId) {
      setFeedback({
        type: "error",
        text: "Please select an active conversion rule.",
      });
      return;
    }

    const sourceQty = Number.parseInt(execSourceQty, 10);
    if (!Number.isInteger(sourceQty) || sourceQty < 1) {
      setFeedback({
        type: "error",
        text: "Source qty must be a positive whole number.",
      });
      return;
    }

    const reason = execReason.trim();
    if (reason.length < 2) {
      setFeedback({
        type: "error",
        text: "Please enter a reason for the conversion.",
      });
      return;
    }

    if (!conversionRequestIdRef.current) {
      conversionRequestIdRef.current = crypto.randomUUID();
    }
    const requestId = conversionRequestIdRef.current;

    startTransition(async () => {
      const res = await executeStockConversionAction({
        requestId,
        ruleId: execRuleId,
        sourceQty,
        reason,
      });

      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }

      resetConversionRequestId();
      setExecSourceQty("1");
      setExecReason("");
      setFeedback({
        type: "success",
        text: `Converted ${res.data.sourceQty} source unit(s) into ${res.data.targetQty} target unit(s).`,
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
          onClick={() => tab === "products" ? openCreateModal() : tab === "categories" ? setCategoryForm("create") : document.getElementById("conversion-form")?.focus()}
          className="bg-blue-600 text-white px-6 py-3 rounded-xl shadow-md hover:bg-blue-700 transition-colors cursor-pointer">
          {tab === "products" ? "+ เพิ่มสินค้า" : tab === "categories" ? "+ เพิ่มหมวดหมู่" : "+ สร้างกฎการแปลงหน่วย"}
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

      <div role="tablist" aria-label="จัดการสินค้า" className="mb-4 flex gap-2">
        {[["products","สินค้า"],["categories","หมวดหมู่"],["conversions","แปลงหน่วยสต็อก"]].map(([id,label]) => (
          <button key={id} id={`products-tab-${id}`} type="button" role="tab" aria-selected={tab === id}
            className="rounded-lg bg-white px-4 py-2 aria-selected:bg-blue-600 aria-selected:text-white"
            onClick={() => { setTab(id); setFeedback(null); }}>{label}</button>
        ))}
      </div>
      {tab === "categories" && <div className="flex h-[calc(100dvh-13rem)] min-h-0 flex-col">
        <CategoriesPanel categories={categories} categoryForm={categoryForm} onOpenEdit={setCategoryForm}
          onCloseForm={() => setCategoryForm(null)} onFeedback={setFeedback} />
      </div>}
      <div hidden={tab !== "products"}>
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
          maxLength={100}
          placeholder="Search by product name, SKU, or category..."
          value={search}
          onChange={(e) => {
            const value = e.target.value;
            setSearch(value);
            clearTimeout(searchTimer.current);
            if (!value.trim()) navigateWithQuery("", activeFilter, 1);
            else searchTimer.current = setTimeout(() => navigateWithQuery(value, activeFilter, 1), 300);
          }}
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

                  <td className="p-5 font-medium">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>{product.name}</span>
                      {product.variantGroup && (
                        <span className="inline-block px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-xs font-medium">
                          {product.variantGroup}
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="p-5">{product.category}</td>

                  <td className="p-5">{formatThb(product.priceMinor)}</td>

                  <td
                    className={`p-5 font-medium ${
                      product.stockQty <= product.lowStockThreshold
                        ? "text-red-600"
                        : "text-green-600"
                    }`}>
                    {product.stockQty} {product.unitName}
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
                disabled={initialData.page <= 1 || isPending || search.trim() !== initialSearch}
                onClick={() =>
                  navigateWithQuery(initialSearch, initialActiveFilter, initialData.page - 1)
                }
                className="px-3 py-1.5 border rounded-lg disabled:opacity-40 cursor-pointer">
                Previous
              </button>
              <button
                type="button"
                disabled={initialData.page >= initialData.totalPages || isPending || search.trim() !== initialSearch}
                onClick={() =>
                  navigateWithQuery(initialSearch, initialActiveFilter, initialData.page + 1)
                }
                className="px-3 py-1.5 border rounded-lg disabled:opacity-40 cursor-pointer">
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      </div>
      <div hidden={tab !== "conversions"}>
      {/* Stock Conversions */}
      <section className="mt-10 space-y-6">
        <div>
          <h2 className="text-3xl font-bold">Stock Conversions</h2>
          <p className="text-gray-500 mt-1">
            Define pack-to-piece or batch conversion rules and convert stock
            atomically.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Create Conversion Rule */}
          <form
            id="conversion-form" tabIndex={-1} onSubmit={handleCreateConversionRule}
            className="bg-white rounded-xl shadow p-6 space-y-4">
            <h3 className="text-lg font-semibold">Create Conversion Rule</h3>

            <div>
              <label
                htmlFor="conv-source-sku"
                className="block text-sm font-medium mb-1">
                Source SKU
              </label>
              <select
                id="conv-source-sku"
                value={convSourceProductId}
                onChange={(e) => setConvSourceProductId(e.target.value)}
                disabled={isPending}
                required
                className="w-full border rounded-lg px-3 py-2 bg-white">
                <option value="">Select source product...</option>
                {allActiveProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.name} ({p.unitName})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="conv-target-sku"
                className="block text-sm font-medium mb-1">
                Target SKU
              </label>
              <select
                id="conv-target-sku"
                value={convTargetProductId}
                onChange={(e) => setConvTargetProductId(e.target.value)}
                disabled={isPending}
                required
                className="w-full border rounded-lg px-3 py-2 bg-white">
                <option value="">Select target product...</option>
                {allActiveProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.name} ({p.unitName})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="conv-output-qty"
                className="block text-sm font-medium mb-1">
                Output Qty per 1 Source
              </label>
              <input
                id="conv-output-qty"
                type="number"
                min={1}
                step={1}
                required
                value={convOutputQty}
                onChange={(e) => setConvOutputQty(e.target.value)}
                disabled={isPending}
                className="w-full border rounded-lg px-3 py-2"
              />
            </div>

            <button
              type="submit"
              disabled={isPending}
              className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium cursor-pointer disabled:opacity-50">
              {isPending ? "Saving..." : "Add Conversion Rule"}
            </button>
          </form>

          {/* Execute Stock Conversion */}
          <form
            onSubmit={handleExecuteConversion}
            className="bg-white rounded-xl shadow p-6 space-y-4">
            <h3 className="text-lg font-semibold">Execute Conversion</h3>

            <div>
              <label
                htmlFor="exec-rule-id"
                className="block text-sm font-medium mb-1">
                Conversion Rule
              </label>
              <select
                id="exec-rule-id"
                value={execRuleId}
                onChange={(e) => {
                  setExecRuleId(e.target.value);
                  resetConversionRequestId();
                }}
                disabled={isPending}
                required
                className="w-full border rounded-lg px-3 py-2 bg-white">
                <option value="">Select active rule...</option>
                {activeConversionRules.map((rule) => (
                  <option key={rule.id} value={rule.id}>
                    {formatProductLabel(rule.sourceProductId)} →{" "}
                    {rule.outputQtyPerSource} ×{" "}
                    {formatProductLabel(rule.targetProductId)} (v{rule.version})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="exec-source-qty"
                  className="block text-sm font-medium mb-1">
                  Source Qty
                </label>
                <input
                  id="exec-source-qty"
                  type="number"
                  min={1}
                  step={1}
                  required
                  value={execSourceQty}
                  onChange={(e) => {
                    setExecSourceQty(e.target.value);
                    resetConversionRequestId();
                  }}
                  disabled={isPending}
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="exec-reason"
                  className="block text-sm font-medium mb-1">
                  Reason
                </label>
                <input
                  id="exec-reason"
                  type="text"
                  required
                  minLength={2}
                  value={execReason}
                  onChange={(e) => {
                    setExecReason(e.target.value);
                    resetConversionRequestId();
                  }}
                  disabled={isPending}
                  placeholder="e.g. Repack whole box into slices"
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isPending || activeConversionRules.length === 0}
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg text-sm font-medium cursor-pointer disabled:opacity-50">
              {isPending ? "Converting..." : "Convert Stock"}
            </button>
          </form>
        </div>

        {/* Conversion Rules List */}
        <div className="bg-white rounded-xl shadow overflow-hidden">
          <div className="px-6 py-4 border-b">
            <h3 className="text-lg font-semibold">Conversion Rules</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left p-4">Source</th>
                  <th className="text-left p-4">Target</th>
                  <th className="text-left p-4">Output / Source</th>
                  <th className="text-left p-4">Version</th>
                  <th className="text-left p-4">Status</th>
                  <th className="text-left p-4">Action</th>
                </tr>
              </thead>
              <tbody>
                {conversionRules.map((rule) => (
                  <tr
                    key={rule.id}
                    className="border-b hover:bg-gray-50 transition-colors">
                    <td className="p-4">
                      {formatProductLabel(rule.sourceProductId)}
                    </td>
                    <td className="p-4">
                      {formatProductLabel(rule.targetProductId)}
                    </td>
                    <td className="p-4 font-medium">
                      {rule.outputQtyPerSource}
                    </td>
                    <td className="p-4 text-gray-500">v{rule.version}</td>
                    <td className="p-4">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded text-xs font-semibold ${
                          rule.active
                            ? "bg-green-100 text-green-800"
                            : "bg-gray-200 text-gray-600"
                        }`}>
                        {rule.active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td className="p-4">
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleToggleRuleActive(rule)}
                        className="text-blue-600 hover:underline cursor-pointer disabled:opacity-50">
                        {rule.active ? "Deactivate" : "Activate"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {conversionRules.length === 0 && (
            <div className="p-6 text-center text-sm text-gray-500">
              No conversion rules defined yet.
            </div>
          )}
        </div>

        {/* Recent Stock Conversions History */}
        <div className="bg-white rounded-xl shadow overflow-hidden">
          <div className="px-6 py-4 border-b">
            <h3 className="text-lg font-semibold">Recent Stock Conversions</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left p-4">Date</th>
                  <th className="text-left p-4">Source</th>
                  <th className="text-left p-4">Target</th>
                  <th className="text-left p-4">Rule Ver.</th>
                  <th className="text-left p-4">Reason</th>
                </tr>
              </thead>
              <tbody>
                {stockConversions.map((conv) => (
                  <tr
                    key={conv.id}
                    className="border-b hover:bg-gray-50 transition-colors">
                    <td className="p-4 text-gray-600 whitespace-nowrap">
                      {formatTimestamp(conv.createdAt)}
                    </td>
                    <td className="p-4">
                      <span className="font-medium text-red-600">
                        -{conv.sourceQty}
                      </span>{" "}
                      {formatProductLabel(conv.sourceProductId)}
                    </td>
                    <td className="p-4">
                      <span className="font-medium text-green-600">
                        +{conv.targetQty}
                      </span>{" "}
                      {formatProductLabel(conv.targetProductId)}
                    </td>
                    <td className="p-4 text-gray-500">v{conv.ruleVersion}</td>
                    <td className="p-4">{conv.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {stockConversions.length === 0 && (
            <div className="p-6 text-center text-sm text-gray-500">
              No stock conversions recorded yet.
            </div>
          )}
        </div>
      </section>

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
                <select aria-label="หมวดหมู่" required value={categoryId} onChange={e => setCategoryId(e.target.value)} className="w-full rounded-lg border p-2">
                    <option value="">เลือกหมวดหมู่</option>
                    {categoryOptions.map(item => <option key={item.id} value={item.id}>{item.name}{item.active ? "" : " (ปิดใช้งาน)"}</option>)}
                  </select>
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

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium mb-1">
                    Unit Name
                  </label>
                  <input
                    type="text"
                    value={unitName}
                    onChange={(e) => setUnitName(e.target.value)}
                    disabled={isPending}
                    placeholder="pcs"
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">
                    Low Stock Threshold
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={lowStockThreshold}
                    onChange={(e) => setLowStockThreshold(e.target.value)}
                    disabled={isPending}
                    className="w-full border rounded-lg px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Variant Group (optional)
                </label>
                <input
                  type="text"
                  value={variantGroup}
                  onChange={(e) => setVariantGroup(e.target.value)}
                  disabled={isPending}
                  placeholder="e.g. Pandan Chiffon"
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
