"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Package, Plus, Tag, Tags } from "lucide-react";
import {
  inputStyle,
  labelStyle,
  pageStyle,
  panelStyle,
  primaryButton,
  rowAction,
  secondaryButton,
  titleStyle,
} from "@/components/ui/styles";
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

type ActionArea = "create" | "status" | "bundle";

interface Feedback {
  area: ActionArea;
  type: "success" | "error";
  text: string;
}

const fieldStyle = `${inputStyle} min-h-11`;
const submitStyle = `${primaryButton} min-h-11 w-full sm:w-auto`;

function FeedbackBanner({ feedback }: { feedback: Feedback }) {
  return (
    <p
      role={feedback.type === "error" ? "alert" : "status"}
      className={`rounded-lg px-3 py-2.5 text-sm ${
        feedback.type === "error" ? "bg-danger-bg text-danger" : "bg-success-bg text-success"
      }`}>
      {feedback.text}
    </p>
  );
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
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [pendingArea, setPendingArea] = useState<ActionArea | null>(null);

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
  const bundleSelectRef = useRef<HTMLSelectElement>(null);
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
      setFeedback({ area: "create", type: "error", text: "Promotion name is required." });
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
        area: "create",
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
          area: "create",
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
          area: "create",
          type: "error",
          text: "Discount percentage must be between 0.01 and 100.",
        });
        return;
      }
      payloadDiscountBps = Math.round(parsedPercent * 100);
    }

    setPendingArea("create");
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
          setFeedback({ area: "create", type: "error", text: result.message });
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
          area: "create",
          type: "success",
          text: `Promotion "${trimmedName}" created.`,
        });
        router.refresh();
      } catch {
        setFeedback({
          area: "create",
          type: "error",
          text: "Failed to create promotion. Please try again.",
        });
      }
    });
  };

  const handleToggleActive = (promo: PromotionDTO) => {
    setFeedback(null);
    setPendingArea("status");
    startTransition(async () => {
      try {
        const result = await setPromotionActiveAction({
          id: promo.id,
          active: !promo.active,
        });
        if (!result.ok) {
          setFeedback({ area: "status", type: "error", text: result.message });
          return;
        }
        setFeedback({
          area: "status",
          type: "success",
          text: `Promotion "${promo.name}" ${promo.active ? "deactivated" : "activated"}.`,
        });
        router.refresh();
      } catch {
        setFeedback({
          area: "status",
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
      setFeedback({ area: "bundle", type: "error", text: "Please select a bundle product." });
      return;
    }

    const components: Array<{ componentProductId: string; qty: number }> = [];
    for (const row of bundleRows) {
      if (!row.componentProductId) {
        setFeedback({
          area: "bundle",
          type: "error",
          text: "Select a component SKU for every row.",
        });
        return;
      }
      if (row.componentProductId === selectedBundleProductId) {
        setFeedback({
          area: "bundle",
          type: "error",
          text: "A bundle product cannot include itself as a component.",
        });
        return;
      }
      const parsedQty = Number.parseInt(row.qty, 10);
      if (!Number.isInteger(parsedQty) || parsedQty <= 0) {
        setFeedback({
          area: "bundle",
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

    setPendingArea("bundle");
    startTransition(async () => {
      try {
        const result = await setBundleComponentsAction({
          bundleProductId: selectedBundleProductId,
          components,
        });
        if (!result.ok) {
          setFeedback({ area: "bundle", type: "error", text: result.message });
          return;
        }
        setFeedback({
          area: "bundle",
          type: "success",
          text: "Bundle components saved.",
        });
        router.refresh();
      } catch {
        setFeedback({
          area: "bundle",
          type: "error",
          text: "Failed to save bundle components. Please try again.",
        });
      }
    });
  };

  return (
    <div className={pageStyle}>
      <header>
        <h1 className={titleStyle}>Promotions &amp; Bundles</h1>
        <p className="mt-1 text-sm text-muted">
          Manage discounts and the stock components sold in bundles.
        </p>
      </header>

      <section aria-labelledby="create-promotion-heading" className={panelStyle}>
        <header className="flex items-center gap-3 border-b border-border-warm px-4 py-4 sm:px-5">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-warm text-primary">
            <Tag size={17} aria-hidden />
          </span>
          <h2 id="create-promotion-heading" className="font-semibold">Create Promotion</h2>
        </header>

        <form onSubmit={handleCreatePromotion} className="space-y-4 p-4 sm:p-5">
          <div className="grid gap-4 md:grid-cols-3">
            <label className={labelStyle}>
              Name
              <input
                id="promo-name"
                type="text"
                value={name}
                disabled={isPending}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Buy 4 Get 1 Free"
                className={fieldStyle}
              />
            </label>

            <label className={labelStyle}>
              Type
              <select
                id="promo-type"
                value={type}
                disabled={isPending}
                onChange={(e) =>
                  setType(e.target.value as "BUY_X_GET_Y" | "PERCENT_DISCOUNT")
                }
                className={fieldStyle}>
                <option value="BUY_X_GET_Y">Buy X Get Y Free</option>
                <option value="PERCENT_DISCOUNT">Percent Discount</option>
              </select>
            </label>

            <label className={labelStyle}>
              Target Product
              <select
                id="promo-target"
                value={targetProductId}
                disabled={isPending}
                onChange={(e) => setTargetProductId(e.target.value)}
                className={fieldStyle}>
                <option value="">All Products</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.sku} — {product.name} ({formatThb(product.priceMinor)})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
            {type === "BUY_X_GET_Y" ? (
              <>
                <label className={labelStyle}>
                  Buy Qty
                  <input
                    id="promo-buy-qty"
                    type="number"
                    min={1}
                    step={1}
                    value={buyQty}
                    disabled={isPending}
                    onChange={(e) => setBuyQty(e.target.value)}
                    className={fieldStyle}
                  />
                </label>
                <label className={labelStyle}>
                  Free Qty
                  <input
                    id="promo-free-qty"
                    type="number"
                    min={1}
                    step={1}
                    value={freeQty}
                    disabled={isPending}
                    onChange={(e) => setFreeQty(e.target.value)}
                    className={fieldStyle}
                  />
                </label>
              </>
            ) : (
              <label className={labelStyle}>
                Discount %
                <input
                  id="promo-percent"
                  type="number"
                  min={0.01}
                  max={100}
                  step="0.01"
                  value={discountPercent}
                  disabled={isPending}
                  onChange={(e) => setDiscountPercent(e.target.value)}
                  className={fieldStyle}
                />
              </label>
            )}

            <label className={labelStyle}>
              Max Applications (optional)
              <input
                id="promo-max-apps"
                type="number"
                min={1}
                step={1}
                value={maxApplications}
                disabled={isPending}
                onChange={(e) => setMaxApplications(e.target.value)}
                placeholder="Unlimited"
                className={fieldStyle}
              />
            </label>
          </div>

          <div className="grid gap-4 border-t border-border-warm pt-4 sm:grid-cols-2">
            <label className={labelStyle}>
              Start Date/Time (optional)
              <input
                id="promo-starts-at"
                type="datetime-local"
                value={startsAt}
                disabled={isPending}
                onChange={(e) => setStartsAt(e.target.value)}
                className={fieldStyle}
              />
            </label>
            <label className={labelStyle}>
              End Date/Time (optional)
              <input
                id="promo-ends-at"
                type="datetime-local"
                value={endsAt}
                disabled={isPending}
                onChange={(e) => setEndsAt(e.target.value)}
                className={fieldStyle}
              />
            </label>
          </div>

          {feedback?.area === "create" && <FeedbackBanner feedback={feedback} />}

          <div className="flex justify-end">
            <button type="submit" disabled={isPending} className={submitStyle}>
              <Plus size={16} aria-hidden />
              {isPending && pendingArea === "create" ? "Saving..." : "Create Promotion"}
            </button>
          </div>
        </form>
      </section>

      <section aria-labelledby="promotions-heading" className={panelStyle}>
        <header className="flex items-center gap-3 border-b border-border-warm px-4 py-4 sm:px-5">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-warm text-primary">
            <Tags size={17} aria-hidden />
          </span>
          <h2 id="promotions-heading" className="font-semibold">
            Promotions <span className="text-sm font-medium text-muted">({promotions.length})</span>
          </h2>
        </header>

        {feedback?.area === "status" && (
          <div className="p-4 sm:px-5">
            <FeedbackBanner feedback={feedback} />
          </div>
        )}

        {promotions.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">No promotions configured yet.</p>
        ) : (
          <div
            role="region"
            aria-label="Promotion rules"
            tabIndex={0}
            className="scrollbar-subtle overflow-x-auto rounded-b-2xl">
            <table className="w-full min-w-[45rem] text-left text-sm">
              <thead className="border-b border-border-warm bg-canvas text-muted">
                <tr className="[&>th]:px-4 [&>th]:py-3 [&>th]:font-medium sm:[&>th]:px-5">
                  <th scope="col">Name</th>
                  <th scope="col">Rule</th>
                  <th scope="col">Target</th>
                  <th scope="col">Schedule</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-warm">
                {promotions.map((promo) => {
                  const targetProduct = promo.productId ? productById.get(promo.productId) : undefined;
                  const targetLabel = promo.productId
                    ? promo.productName
                      ? `${promo.productSku ?? ""} ${promo.productName}`.trim()
                      : targetProduct
                        ? `${targetProduct.sku} ${targetProduct.name}`
                        : promo.productId
                    : "All Products";

                  return (
                    <tr key={promo.id} className="hover:bg-canvas/60 [&>td]:px-4 [&>td]:py-2.5 sm:[&>td]:px-5">
                      <td className="wrap-anywhere font-semibold">{promo.name}</td>
                      <td>
                        {describeRule(promo)}
                        {promo.maxApplications ? (
                          <span className="block text-xs text-muted">Max {promo.maxApplications}</span>
                        ) : null}
                      </td>
                      <td className="wrap-anywhere text-muted">{targetLabel}</td>
                      <td className="text-xs text-muted">
                        {promo.startsAt || promo.endsAt ? (
                          <div className="space-y-0.5">
                            {promo.startsAt && <p><span className="font-medium">From</span> {formatDateTime(promo.startsAt)}</p>}
                            {promo.endsAt && <p><span className="font-medium">Until</span> {formatDateTime(promo.endsAt)}</p>}
                          </div>
                        ) : "Always"}
                      </td>
                      <td>
                        <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
                          promo.active ? "bg-success-bg text-success" : "bg-canvas text-muted"
                        }`}>
                          {promo.active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="text-right">
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleToggleActive(promo)}
                          aria-label={`${promo.active ? "Deactivate" : "Activate"} ${promo.name}`}
                          className={`${rowAction} min-h-11 ${
                            promo.active ? "text-danger hover:bg-danger-bg" : "text-success hover:bg-success-bg"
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

      <section aria-labelledby="bundle-heading" className={panelStyle}>
        <header className="flex items-start gap-3 border-b border-border-warm px-4 py-4 sm:px-5">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-warm text-primary">
            <Package size={17} aria-hidden />
          </span>
          <div>
            <h2 id="bundle-heading" className="font-semibold">Virtual-SKU Bundle Editor</h2>
            <p className="mt-0.5 text-sm text-muted">Choose the component SKUs deducted from stock when a bundle sells.</p>
          </div>
        </header>

        <div className="grid xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <form onSubmit={handleSaveBundle} className="min-w-0 space-y-4 p-4 sm:p-5">
            <label className={labelStyle}>
              Bundle Product
              <select
                id="bundle-product"
                ref={bundleSelectRef}
                value={selectedBundleProductId}
                disabled={isPending}
                onChange={(e) => handleSelectBundleProduct(e.target.value)}
                className={fieldStyle}>
                <option value="">Select a bundle product...</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.sku} — {product.name}
                  </option>
                ))}
              </select>
            </label>

            <fieldset className="min-w-0 space-y-2">
              <legend className="mb-1 text-sm font-semibold">Component SKUs</legend>
              {bundleRows.map((row) => (
                <div
                  key={row.key}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-lg border border-border-warm bg-canvas p-2.5 sm:grid-cols-[minmax(0,1fr)_5rem_auto]">
                  <label className={`${labelStyle} col-span-2 sm:col-span-1`}>
                    Product
                    <select
                      aria-label="Component product"
                      value={row.componentProductId}
                      disabled={isPending}
                      onChange={(e) => updateBundleRow(row.key, "componentProductId", e.target.value)}
                      className={fieldStyle}>
                      <option value="">Select component SKU...</option>
                      {products
                        .filter((p) => p.id !== selectedBundleProductId)
                        .map((product) => (
                          <option key={product.id} value={product.id}>
                            {product.sku} — {product.name}
                          </option>
                        ))}
                    </select>
                  </label>

                  <label className={labelStyle}>
                    Quantity
                    <input
                      type="number"
                      aria-label="Component quantity"
                      min={1}
                      step={1}
                      value={row.qty}
                      disabled={isPending}
                      onChange={(e) => updateBundleRow(row.key, "qty", e.target.value)}
                      className={fieldStyle}
                    />
                  </label>

                  <button
                    type="button"
                    disabled={isPending || bundleRows.length <= 1}
                    onClick={() => removeBundleRow(row.key)}
                    className={`${rowAction} min-h-11 text-danger hover:bg-danger-bg`}>
                    Remove
                  </button>
                </div>
              ))}

              <button
                type="button"
                disabled={isPending}
                onClick={addBundleRow}
                className={`${secondaryButton} min-h-11`}>
                + Add Component
              </button>
            </fieldset>

            {feedback?.area === "bundle" && <FeedbackBanner feedback={feedback} />}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isPending || !selectedBundleProductId}
                className={submitStyle}>
                {isPending && pendingArea === "bundle" ? "Saving..." : "Save Bundle Components"}
              </button>
            </div>
          </form>

          <div className="min-w-0 border-t border-border-warm p-4 sm:p-5 xl:border-t-0 xl:border-l">
            <h3 className="mb-3 font-semibold">
              Configured Bundles <span className="text-sm font-medium text-muted">({bundleProducts.length})</span>
            </h3>
            {bundleProducts.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border-warm bg-canvas p-4 text-sm text-muted">
                No bundles configured yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {bundleProducts.map((bundle) => (
                  <li key={bundle.id} className="flex items-start justify-between gap-3 rounded-lg border border-border-warm px-3 py-2.5">
                    <div className="min-w-0 wrap-anywhere">
                      <p className="text-sm font-semibold">{bundle.sku} — {bundle.name}</p>
                      <ul className="mt-1 space-y-0.5 text-sm text-muted">
                        {bundle.components.map((comp) => {
                          const prod = productById.get(comp.componentProductId);
                          const label = comp.name || prod?.name || comp.componentProductId;
                          const sku = comp.sku || prod?.sku;
                          return (
                            <li key={comp.componentProductId}>
                              <span className="font-medium tabular-nums">{comp.qty}×</span> {sku ? `${sku} — ` : ""}{label}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => {
                        handleSelectBundleProduct(bundle.id);
                        bundleSelectRef.current?.focus();
                      }}
                      aria-label={`Edit ${bundle.name}`}
                      className={`${rowAction} min-h-11 shrink-0 text-ink hover:bg-canvas`}>
                      Edit
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
