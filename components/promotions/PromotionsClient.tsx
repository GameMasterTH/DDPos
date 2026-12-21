"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb } from "@/lib/currency";
import {
  createPromotionAction,
  setBundleComponentsAction,
  setPromotionActiveAction,
} from "@/modules/promotions/actions";
import type {
  BundleProductDTO,
  PromotionDTO,
} from "@/modules/promotions/service";

export interface PromotionProductOption {
  id: string;
  sku: string;
  name: string;
  category: string;
  priceMinor: number;
  stockQty: number;
}

interface PromotionsClientProps {
  promotions: PromotionDTO[];
  bundleProducts: BundleProductDTO[];
  products: PromotionProductOption[];
}

interface BundleRow {
  key: string;
  componentProductId: string;
  qty: string;
}

function makeBundleRow(key: string): BundleRow {
  return { key, componentProductId: "", qty: "1" };
}

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString(DEFAULT_LOCALE, {
    timeZone: DEFAULT_TIMEZONE,
  });
}

function describeRule(promo: PromotionDTO): string {
  if (promo.type === "BUY_X_GET_Y") {
    const buy = promo.buyQty ?? 0;
    const free = promo.freeQty ?? 0;
    return `Buy ${buy}, Get ${free} Free`;
  }
  const percent = ((promo.discountBps ?? 0) / 100).toFixed(2).replace(/\.00$/, "");
  return `${percent}% Off`;
}

export default function PromotionsClient({
  promotions,
  bundleProducts,
  products,
}: PromotionsClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Create Promotion form state
  const [name, setName] = useState("");
  const [type, setType] = useState<"BUY_X_GET_Y" | "PERCENT_DISCOUNT">(
    "BUY_X_GET_Y",
  );
  const [targetProductId, setTargetProductId] = useState("");
  const [buyQty, setBuyQty] = useState("4");
  const [freeQty, setFreeQty] = useState("1");
  const [discountPercent, setDiscountPercent] = useState("10");
  const [maxApplications, setMaxApplications] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");

  // Bundle Editor state
  const rowCounterRef = useRef(1);
  const [selectedBundleProductId, setSelectedBundleProductId] = useState("");
  const [bundleRows, setBundleRows] = useState<BundleRow[]>([
    makeBundleRow("row-1"),
  ]);

  const productById = new Map(products.map((p) => [p.id, p]));

  const handleCreatePromotion = (event: React.FormEvent) => {
    event.preventDefault();
    setFeedback(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFeedback({ type: "error", text: "Promotion name is required." });
      return;
    }

    const parsedMax = maxApplications.trim()
      ? Number.parseInt(maxApplications, 10)
      : null;
    if (
      parsedMax !== null &&
      (!Number.isInteger(parsedMax) || parsedMax <= 0)
    ) {
      setFeedback({
        type: "error",
        text: "Max applications must be a positive whole number.",
      });
      return;
    }

    let payloadBuyQty: number | null = null;
    let payloadFreeQty: number | null = null;
    let payloadDiscountBps: number | null = null;

    if (type === "BUY_X_GET_Y") {
      payloadBuyQty = Number.parseInt(buyQty, 10);
      payloadFreeQty = Number.parseInt(freeQty, 10);
      if (
        !Number.isInteger(payloadBuyQty) ||
        payloadBuyQty <= 0 ||
        !Number.isInteger(payloadFreeQty) ||
        payloadFreeQty <= 0
      ) {
        setFeedback({
          type: "error",
          text: "Buy Qty and Free Qty must be positive whole numbers.",
        });
        return;
      }
    } else {
      const parsedPercent = Number.parseFloat(discountPercent);
      if (
        !Number.isFinite(parsedPercent) ||
        parsedPercent <= 0 ||
        parsedPercent > 100
      ) {
        setFeedback({
          type: "error",
          text: "Discount percentage must be between 0.01 and 100.",
        });
        return;
      }
      payloadDiscountBps = Math.round(parsedPercent * 100);
    }

    startTransition(async () => {
      try {
        const result = await createPromotionAction({
          name: trimmedName,
          type,
          productId: targetProductId || null,
          buyQty: payloadBuyQty,
          freeQty: payloadFreeQty,
          discountBps: payloadDiscountBps,
          maxApplications: parsedMax,
          startsAt: startsAt ? new Date(startsAt).toISOString() : null,
          endsAt: endsAt ? new Date(endsAt).toISOString() : null,
        });

        if (!result.ok) {
          setFeedback({ type: "error", text: result.message });
          return;
        }

        setName("");
        setTargetProductId("");
        setBuyQty("4");
        setFreeQty("1");
        setDiscountPercent("10");
        setMaxApplications("");
        setStartsAt("");
        setEndsAt("");
        setFeedback({
          type: "success",
          text: `Promotion "${trimmedName}" created.`,
        });
        router.refresh();
      } catch {
        setFeedback({
          type: "error",
          text: "Failed to create promotion. Please try again.",
        });
      }
    });
  };

  const handleToggleActive = (promo: PromotionDTO) => {
    setFeedback(null);
    startTransition(async () => {
      try {
        const result = await setPromotionActiveAction({
          id: promo.id,
          active: !promo.active,
        });
        if (!result.ok) {
          setFeedback({ type: "error", text: result.message });
          return;
        }
        setFeedback({
          type: "success",
          text: `Promotion "${promo.name}" ${promo.active ? "deactivated" : "activated"}.`,
        });
        router.refresh();
      } catch {
        setFeedback({
          type: "error",
          text: "Failed to update promotion status. Please try again.",
        });
      }
    });
  };

  const updateBundleRow = (
    key: string,
    field: "componentProductId" | "qty",
    value: string,
  ) => {
    setBundleRows((prev) =>
      prev.map((row) => (row.key === key ? { ...row, [field]: value } : row)),
    );
  };

  const addBundleRow = () => {
    rowCounterRef.current += 1;
    setBundleRows((prev) => [
      ...prev,
      makeBundleRow(`row-${rowCounterRef.current}`),
    ]);
  };

  const removeBundleRow = (key: string) => {
    setBundleRows((prev) =>
      prev.length > 1 ? prev.filter((row) => row.key !== key) : prev,
    );
  };

  const handleSelectBundleProduct = (productId: string) => {
    setSelectedBundleProductId(productId);
    const existing = bundleProducts.find((b) => b.id === productId);
    if (existing && existing.components.length > 0) {
      setBundleRows(
        existing.components.map((comp, index) => {
          rowCounterRef.current += 1;
          return {
            key: `row-${rowCounterRef.current}-${index}`,
            componentProductId: comp.componentProductId,
            qty: String(comp.qty),
          };
        }),
      );
    } else {
      rowCounterRef.current += 1;
      setBundleRows([makeBundleRow(`row-${rowCounterRef.current}`)]);
    }
  };

  const handleSaveBundle = (event: React.FormEvent) => {
    event.preventDefault();
    setFeedback(null);

    if (!selectedBundleProductId) {
      setFeedback({ type: "error", text: "Please select a bundle product." });
      return;
    }

    const components: Array<{ componentProductId: string; qty: number }> = [];
    for (const row of bundleRows) {
      if (!row.componentProductId) {
        setFeedback({
          type: "error",
          text: "Select a component SKU for every row.",
        });
        return;
      }
      if (row.componentProductId === selectedBundleProductId) {
        setFeedback({
          type: "error",
          text: "A bundle product cannot include itself as a component.",
        });
        return;
      }
      const parsedQty = Number.parseInt(row.qty, 10);
      if (!Number.isInteger(parsedQty) || parsedQty <= 0) {
        setFeedback({
          type: "error",
          text: "Component quantity must be a positive whole number.",
        });
        return;
      }
      components.push({
        componentProductId: row.componentProductId,
        qty: parsedQty,
      });
    }

    startTransition(async () => {
      try {
        const result = await setBundleComponentsAction({
          bundleProductId: selectedBundleProductId,
          components,
        });
        if (!result.ok) {
          setFeedback({ type: "error", text: result.message });
          return;
        }
        setFeedback({
          type: "success",
          text: "Bundle components saved.",
        });
        router.refresh();
      } catch {
        setFeedback({
          type: "error",
          text: "Failed to save bundle components. Please try again.",
        });
      }
    });
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-8">
      <div>
        <h1 className="text-4xl sm:text-5xl font-bold">Promotions & Bundles</h1>
        <p className="text-gray-500 mt-2">
          Configure buy-X-get-Y deals, percentage discounts, and virtual SKU
          bundles.
        </p>
      </div>

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-3 text-sm ${
            feedback.type === "error"
              ? "border-red-200 bg-red-50 text-red-700"
              : "border-green-200 bg-green-50 text-green-800"
          }`}>
          {feedback.text}
        </div>
      )}

      {/* Create Promotion Form */}
      <section className="bg-white rounded-xl shadow p-4 sm:p-6">
        <h2 className="text-xl font-semibold mb-4">Create Promotion</h2>

        <form onSubmit={handleCreatePromotion} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="promo-name"
                className="block text-sm font-medium text-gray-700 mb-1">
                Name
              </label>
              <input
                id="promo-name"
                type="text"
                value={name}
                disabled={isPending}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Buy 4 Get 1 Free"
                className="w-full border rounded-lg px-3 py-2 min-h-[42px]"
              />
            </div>

            <div>
              <label
                htmlFor="promo-type"
                className="block text-sm font-medium text-gray-700 mb-1">
                Type
              </label>
              <select
                id="promo-type"
                value={type}
                disabled={isPending}
                onChange={(e) =>
                  setType(e.target.value as "BUY_X_GET_Y" | "PERCENT_DISCOUNT")
                }
                className="w-full border rounded-lg px-3 py-2 min-h-[42px] bg-white">
                <option value="BUY_X_GET_Y">Buy X Get Y Free</option>
                <option value="PERCENT_DISCOUNT">Percent Discount</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="promo-target"
                className="block text-sm font-medium text-gray-700 mb-1">
                Target Product
              </label>
              <select
                id="promo-target"
                value={targetProductId}
                disabled={isPending}
                onChange={(e) => setTargetProductId(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 min-h-[42px] bg-white">
                <option value="">All Products</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.sku} — {product.name} ({formatThb(product.priceMinor)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            {type === "BUY_X_GET_Y" ? (
              <>
                <div>
                  <label
                    htmlFor="promo-buy-qty"
                    className="block text-sm font-medium text-gray-700 mb-1">
                    Buy Qty
                  </label>
                  <input
                    id="promo-buy-qty"
                    type="number"
                    min={1}
                    step={1}
                    value={buyQty}
                    disabled={isPending}
                    onChange={(e) => setBuyQty(e.target.value)}
                    className="w-full border rounded-lg px-3 py-2 min-h-[42px]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="promo-free-qty"
                    className="block text-sm font-medium text-gray-700 mb-1">
                    Free Qty
                  </label>
                  <input
                    id="promo-free-qty"
                    type="number"
                    min={1}
                    step={1}
                    value={freeQty}
                    disabled={isPending}
                    onChange={(e) => setFreeQty(e.target.value)}
                    className="w-full border rounded-lg px-3 py-2 min-h-[42px]"
                  />
                </div>
              </>
            ) : (
              <div>
                <label
                  htmlFor="promo-percent"
                  className="block text-sm font-medium text-gray-700 mb-1">
                  Discount %
                </label>
                <input
                  id="promo-percent"
                  type="number"
                  min={0.01}
                  max={100}
                  step="0.01"
                  value={discountPercent}
                  disabled={isPending}
                  onChange={(e) => setDiscountPercent(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 min-h-[42px]"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="promo-max-apps"
                className="block text-sm font-medium text-gray-700 mb-1">
                Max Applications (optional)
              </label>
              <input
                id="promo-max-apps"
                type="number"
                min={1}
                step={1}
                value={maxApplications}
                disabled={isPending}
                onChange={(e) => setMaxApplications(e.target.value)}
                placeholder="Unlimited"
                className="w-full border rounded-lg px-3 py-2 min-h-[42px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="promo-starts-at"
                className="block text-sm font-medium text-gray-700 mb-1">
                Start Date/Time (optional)
              </label>
              <input
                id="promo-starts-at"
                type="datetime-local"
                value={startsAt}
                disabled={isPending}
                onChange={(e) => setStartsAt(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 min-h-[42px]"
              />
            </div>

            <div>
              <label
                htmlFor="promo-ends-at"
                className="block text-sm font-medium text-gray-700 mb-1">
                End Date/Time (optional)
              </label>
              <input
                id="promo-ends-at"
                type="datetime-local"
                value={endsAt}
                disabled={isPending}
                onChange={(e) => setEndsAt(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 min-h-[42px]"
              />
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isPending}
              className="rounded-lg bg-[#793E25] hover:bg-[#65321E] disabled:bg-[#793E25]/45 text-white px-5 py-2.5 min-h-[42px] font-medium transition cursor-pointer disabled:cursor-not-allowed">
              {isPending ? "Saving..." : "Create Promotion"}
            </button>
          </div>
        </form>
      </section>

      {/* Promotions List */}
      <section className="bg-white rounded-xl shadow p-4 sm:p-6">
        <h2 className="text-xl font-semibold mb-4">
          Promotions ({promotions.length})
        </h2>

        {promotions.length === 0 ? (
          <p className="text-gray-500 py-4">No promotions configured yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="border-b text-gray-600">
                <tr>
                  <th className="py-2 pr-4 font-medium">Name</th>
                  <th className="py-2 pr-4 font-medium">Rule</th>
                  <th className="py-2 pr-4 font-medium">Target</th>
                  <th className="py-2 pr-4 font-medium">Schedule</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {promotions.map((promo) => {
                  const targetProduct = promo.productId
                    ? productById.get(promo.productId)
                    : undefined;
                  const targetLabel = promo.productId
                    ? promo.productName
                      ? `${promo.productSku ?? ""} ${promo.productName}`.trim()
                      : targetProduct
                        ? `${targetProduct.sku} ${targetProduct.name}`
                        : promo.productId
                    : "All Products";

                  return (
                    <tr key={promo.id}>
                      <td className="py-3 pr-4 font-medium text-gray-900">
                        {promo.name}
                      </td>
                      <td className="py-3 pr-4">
                        {describeRule(promo)}
                        {promo.maxApplications
                          ? ` (max ${promo.maxApplications})`
                          : ""}
                      </td>
                      <td className="py-3 pr-4 text-gray-600">{targetLabel}</td>
                      <td className="py-3 pr-4 text-gray-500">
                        {promo.startsAt || promo.endsAt
                          ? `${formatDateTime(promo.startsAt)} – ${formatDateTime(promo.endsAt)}`
                          : "Always"}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                            promo.active
                              ? "bg-green-100 text-green-800"
                              : "bg-gray-200 text-gray-700"
                          }`}>
                          {promo.active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleToggleActive(promo)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer disabled:opacity-50 ${
                            promo.active
                              ? "border-gray-300 text-gray-700 hover:bg-gray-100"
                              : "border-green-600 text-green-700 hover:bg-green-50"
                          }`}>
                          {promo.active ? "Deactivate" : "Activate"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Virtual-SKU Bundle Editor */}
      <section className="bg-white rounded-xl shadow p-4 sm:p-6 space-y-6">
        <div>
          <h2 className="text-xl font-semibold">Virtual-SKU Bundle Editor</h2>
          <p className="text-sm text-gray-500 mt-1">
            Map a bundle product SKU to component SKUs deducted from stock on
            sale.
          </p>
        </div>

        <form onSubmit={handleSaveBundle} className="space-y-4">
          <div className="max-w-md">
            <label
              htmlFor="bundle-product"
              className="block text-sm font-medium text-gray-700 mb-1">
              Bundle Product
            </label>
            <select
              id="bundle-product"
              value={selectedBundleProductId}
              disabled={isPending}
              onChange={(e) => handleSelectBundleProduct(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 min-h-[42px] bg-white">
              <option value="">Select a bundle product...</option>
              {products.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.sku} — {product.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium text-gray-700">
                Component SKUs
              </h3>
              <button
                type="button"
                disabled={isPending}
                onClick={addBundleRow}
                className="text-sm text-[#793E25] hover:underline font-medium cursor-pointer disabled:opacity-50">
                + Add Component
              </button>
            </div>

            {bundleRows.map((row) => (
              <div
                key={row.key}
                className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
                <select
                  aria-label="Component product"
                  value={row.componentProductId}
                  disabled={isPending}
                  onChange={(e) =>
                    updateBundleRow(row.key, "componentProductId", e.target.value)
                  }
                  className="flex-1 border rounded-lg px-3 py-2 min-h-[42px] bg-white">
                  <option value="">Select component SKU...</option>
                  {products
                    .filter((p) => p.id !== selectedBundleProductId)
                    .map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.sku} — {product.name}
                      </option>
                    ))}
                </select>

                <input
                  type="number"
                  aria-label="Component quantity"
                  min={1}
                  step={1}
                  value={row.qty}
                  disabled={isPending}
                  onChange={(e) =>
                    updateBundleRow(row.key, "qty", e.target.value)
                  }
                  className="w-full sm:w-28 border rounded-lg px-3 py-2 min-h-[42px]"
                />

                <button
                  type="button"
                  disabled={isPending || bundleRows.length <= 1}
                  onClick={() => removeBundleRow(row.key)}
                  className="px-3 py-2 min-h-[42px] rounded-lg border border-gray-300 text-sm text-red-600 hover:bg-red-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed">
                  Remove
                </button>
              </div>
            ))}
          </div>

          <button
            type="submit"
            disabled={isPending || !selectedBundleProductId}
            className="rounded-lg bg-[#793E25] hover:bg-[#65321E] disabled:bg-[#793E25]/45 text-white px-5 py-2.5 min-h-[42px] font-medium transition cursor-pointer disabled:cursor-not-allowed">
            {isPending ? "Saving..." : "Save Bundle Components"}
          </button>
        </form>

        <div className="border-t pt-4">
          <h3 className="text-lg font-semibold mb-3">
            Configured Bundles ({bundleProducts.length})
          </h3>
          {bundleProducts.length === 0 ? (
            <p className="text-sm text-gray-500">No bundles configured yet.</p>
          ) : (
            <div className="space-y-3">
              {bundleProducts.map((bundle) => (
                <div
                  key={bundle.id}
                  className="rounded-lg border p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <p className="font-medium text-gray-900">
                      {bundle.sku} — {bundle.name}
                    </p>
                    <ul className="text-sm text-gray-600 mt-1 space-y-0.5">
                      {bundle.components.map((comp) => {
                        const prod = productById.get(comp.componentProductId);
                        const label = comp.name || prod?.name || comp.componentProductId;
                        const sku = comp.sku || prod?.sku;
                        return (
                          <li key={comp.componentProductId}>
                            {comp.qty}× {sku ? `${sku} — ` : ""}
                            {label}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => handleSelectBundleProduct(bundle.id)}
                    className="self-start sm:self-center px-3 py-1.5 rounded-lg border border-gray-300 text-xs font-medium text-gray-700 hover:bg-gray-50 cursor-pointer">
                    Edit
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
