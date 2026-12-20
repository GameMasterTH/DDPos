"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatThb, minorToBahtInput, parseBahtToMinor } from "@/lib/currency";
import type { ActionResult } from "@/lib/server/errors";
import {
  listActiveProductsForPosAction,
  lookupPosProductBySkuAction,
} from "@/modules/products/actions";
import {
  evaluatePromotionsForCart,
  type PromotionRuleInput,
} from "@/modules/promotions/engine";
import { checkoutSaleAction } from "@/modules/sales/actions";
import type { ReceiptDTO } from "@/modules/sales/service";
import ReceiptModal from "./ReceiptModal";

export type PosProduct = {
  id: string;
  sku: string;
  name: string;
  category: string;
  priceMinor: number;
  stockQty: number;
  unitName?: string;
  lowStockThreshold?: number;
  isBundle?: boolean;
};

type CartItem = PosProduct & {
  quantity: number;
};

type CheckoutHandler = (input: {
  requestId: string;
  items: Array<{
    productId: string;
    qty: number;
    expectedPriceMinor: number;
  }>;
  cashReceivedMinor: number;
  expectedDiscountMinor?: number;
}) => Promise<ActionResult<ReceiptDTO>>;

interface PosClientProps {
  initialProducts: PosProduct[];
  cashierName?: string;
  openShift?: { id: string; openedAt: string; openingCashMinor: number } | null;
  userRole?: "MANAGER" | "CASHIER";
  activePromotions?: PromotionRuleInput[];
  onCheckout?: CheckoutHandler;
  onLookupSku?: (sku: string) => Promise<ActionResult<PosProduct>>;
  onRefreshProducts?: () => Promise<ActionResult<PosProduct[]>>;
}

const LOW_STOCK_THRESHOLD = 5;

function reconcileCartWithProducts(
  currentCart: CartItem[],
  refreshedProducts: PosProduct[],
): {
  nextCart: CartItem[];
  removedNames: string[];
  clampedNames: string[];
  priceChangedNames: string[];
} {
  const byId = new Map(refreshedProducts.map((product) => [product.id, product]));
  const nextCart: CartItem[] = [];
  const removedNames: string[] = [];
  const clampedNames: string[] = [];
  const priceChangedNames: string[] = [];

  for (const item of currentCart) {
    const fresh = byId.get(item.id);
    if (!fresh || fresh.stockQty <= 0) {
      removedNames.push(item.name);
      continue;
    }

    if (fresh.priceMinor !== item.priceMinor) {
      priceChangedNames.push(fresh.name);
    }

    const nextQty = Math.min(item.quantity, fresh.stockQty);
    if (nextQty < item.quantity) {
      clampedNames.push(`${fresh.name} (${nextQty})`);
    }

    nextCart.push({
      id: fresh.id,
      sku: fresh.sku,
      name: fresh.name,
      category: fresh.category,
      priceMinor: fresh.priceMinor,
      stockQty: fresh.stockQty,
      unitName: fresh.unitName,
      lowStockThreshold: fresh.lowStockThreshold,
      isBundle: fresh.isBundle,
      quantity: nextQty,
    });
  }

  return { nextCart, removedNames, clampedNames, priceChangedNames };
}

export default function PosClient({
  initialProducts,
  openShift,
  userRole,
  activePromotions = [],
  onCheckout = checkoutSaleAction,
  onLookupSku = lookupPosProductBySkuAction,
  onRefreshProducts = listActiveProductsForPosAction,
}: PosClientProps) {
  const cashierShiftMissing = userRole === "CASHIER" && openShift === null;
  const router = useRouter();
  const [products, setProducts] = useState<PosProduct[]>(initialProducts);
  const [prevInitialProducts, setPrevInitialProducts] =
    useState<PosProduct[]>(initialProducts);
  if (prevInitialProducts !== initialProducts) {
    setPrevInitialProducts(initialProducts);
    setProducts(initialProducts);
  }
  const [cart, setCart] = useState<CartItem[]>([]);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [cashInput, setCashInput] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptDTO | null>(null);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const cartRef = useRef<CartItem[]>(cart);

  // Stable idempotency key per cart+cash attempt; reset only when payload changes or checkout succeeds
  const pendingRequestIdRef = useRef<string | null>(null);

  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (isClearConfirmOpen) {
          event.preventDefault();
          setIsClearConfirmOpen(false);
          return;
        }
        if (
          document.activeElement === searchInputRef.current &&
          search.length > 0
        ) {
          event.preventDefault();
          setSearch("");
        }
        return;
      }

      const target = event.target as HTMLElement | null;
      const tagName = target?.tagName;
      if (
        tagName === "INPUT" ||
        tagName === "TEXTAREA" ||
        tagName === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }

      if (event.key === "/" || event.key === "F2") {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isClearConfirmOpen, search]);

  const resetPendingRequestId = () => {
    pendingRequestIdRef.current = null;
  };

  const categories = useMemo(() => {
    const unique = Array.from(new Set(products.map((p) => p.category))).sort(
      (a, b) => a.localeCompare(b),
    );
    return ["All", ...unique];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLowerCase();
    return products.filter((product) => {
      const matchesCategory =
        selectedCategory === "All" || product.category === selectedCategory;
      if (!matchesCategory) return false;
      if (!query) return true;
      return (
        product.name.toLowerCase().includes(query) ||
        product.sku.toLowerCase().includes(query) ||
        product.category.toLowerCase().includes(query)
      );
    });
  }, [products, search, selectedCategory]);

  const addToCart = (product: PosProduct) => {
    if (product.stockQty <= 0 || isPending) {
      return;
    }

    const existing = cartRef.current.find((item) => item.id === product.id);
    if (existing && existing.quantity >= product.stockQty) {
      setErrorMessage(
        `Cannot add more "${product.name}": only ${product.stockQty} in stock.`,
      );
      return;
    }

    setErrorMessage(null);
    resetPendingRequestId();

    setCart((prev) => {
      const found = prev.find((item) => item.id === product.id);
      if (found) {
        if (found.quantity >= product.stockQty) return prev;
        return prev.map((item) =>
          item.id === product.id
            ? { ...product, quantity: item.quantity + 1 }
            : item,
        );
      }
      return [...prev, { ...product, quantity: 1 }];
    });
  };

  const handleSearchKeyDown = async (
    event: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key !== "Enter") return;

    const sku = search.trim();
    if (!sku || isPending || isLookingUp) return;

    event.preventDefault();
    setIsLookingUp(true);

    try {
      const res = await onLookupSku(sku);
      if (!res.ok) {
        setErrorMessage(res.message);
        return;
      }

      const product = res.data;
      setProducts((prev) => {
        const exists = prev.some((item) => item.id === product.id);
        return exists
          ? prev.map((item) => (item.id === product.id ? product : item))
          : [...prev, product];
      });

      const existing = cartRef.current.find((item) => item.id === product.id);
      if (product.stockQty <= 0) {
        setErrorMessage(`Cannot add "${product.name}": out of stock.`);
        setSearch("");
        return;
      }

      if (existing && existing.quantity >= product.stockQty) {
        setErrorMessage(
          `Cannot add more "${product.name}": only ${product.stockQty} in stock.`,
        );
        setSearch("");
        return;
      }

      setCart((prev) => {
        const found = prev.find((item) => item.id === product.id);
        if (found) {
          if (found.quantity >= product.stockQty) return prev;
          return prev.map((item) =>
            item.id === product.id
              ? { ...product, quantity: item.quantity + 1 }
              : item,
          );
        }
        return [...prev, { ...product, quantity: 1 }];
      });

      setSearch("");
      resetPendingRequestId();
      setErrorMessage(null);
    } catch {
      setErrorMessage("Failed to look up SKU. Please try again.");
    } finally {
      setIsLookingUp(false);
    }
  };

  const increaseQty = (id: string) => {
    if (isPending) return;
    setErrorMessage(null);
    resetPendingRequestId();
    setCart((prev) =>
      prev.map((item) =>
        item.id === id && item.quantity < item.stockQty
          ? { ...item, quantity: item.quantity + 1 }
          : item,
      ),
    );
  };

  const decreaseQty = (id: string) => {
    if (isPending) return;
    setErrorMessage(null);
    resetPendingRequestId();
    setCart((prev) =>
      prev
        .map((item) =>
          item.id === id ? { ...item, quantity: item.quantity - 1 } : item,
        )
        .filter((item) => item.quantity > 0),
    );
  };

  const removeItem = (id: string) => {
    if (isPending) return;
    setErrorMessage(null);
    resetPendingRequestId();
    setCart((prev) => prev.filter((item) => item.id !== id));
  };

  const confirmClearCart = () => {
    if (isPending) return;
    setErrorMessage(null);
    resetPendingRequestId();
    setCart([]);
    setCashInput("");
    setIsClearConfirmOpen(false);
  };

  const pricing = useMemo(
    () =>
      evaluatePromotionsForCart(
        cart.map((item) => ({
          productId: item.id,
          unitPriceMinor: item.priceMinor,
          qty: item.quantity,
        })),
        activePromotions,
      ),
    [cart, activePromotions],
  );

  const totalMinor = pricing.netTotalMinor;
  const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);
  const subtotalMinor = pricing.grossTotalMinor;

  const parsedCashMinor = cashInput.trim() ? parseBahtToMinor(cashInput) : null;
  const changePreviewMinor =
    parsedCashMinor !== null && totalMinor > 0
      ? parsedCashMinor - totalMinor
      : null;

  const handleCheckout = () => {
    if (isPending || cashierShiftMissing) return;
    setErrorMessage(null);

    if (cart.length === 0) {
      setErrorMessage("Cart is empty. Select at least one product.");
      return;
    }

    if (parsedCashMinor === null) {
      setErrorMessage("Please enter a valid cash received amount in THB.");
      return;
    }

    if (parsedCashMinor < totalMinor) {
      setErrorMessage(
        `Cash received (${formatThb(parsedCashMinor)}) is less than total (${formatThb(totalMinor)}).`,
      );
      return;
    }

    if (!pendingRequestIdRef.current) {
      pendingRequestIdRef.current = crypto.randomUUID();
    }

    const requestId = pendingRequestIdRef.current;
    const payload = {
      requestId,
      items: cart.map((item) => ({
        productId: item.id,
        qty: item.quantity,
        expectedPriceMinor: item.priceMinor,
      })),
      cashReceivedMinor: parsedCashMinor,
      ...(pricing.discountTotalMinor > 0
        ? { expectedDiscountMinor: pricing.discountTotalMinor }
        : {}),
    };

    startTransition(async () => {
      try {
        const result = await onCheckout(payload);

        if (!result.ok) {
          if (result.code === "PRICE_CHANGED" || result.code === "OUT_OF_STOCK") {
            // Refresh live product prices/stock and generate a fresh key for the revised attempt
            resetPendingRequestId();
            try {
              const refreshed = await onRefreshProducts();
              router.refresh();
              if (refreshed?.ok) {
                setProducts(refreshed.data);
                const {
                  nextCart,
                  removedNames,
                  clampedNames,
                  priceChangedNames,
                } = reconcileCartWithProducts(cartRef.current, refreshed.data);
                setCart(nextCart);

                const details: string[] = [];
                if (priceChangedNames.length > 0) {
                  details.push(`Price updated: ${priceChangedNames.join(", ")}.`);
                }
                if (clampedNames.length > 0) {
                  details.push(`Quantity adjusted: ${clampedNames.join(", ")}.`);
                }
                if (removedNames.length > 0) {
                  details.push(
                    `Removed (unavailable/out of stock): ${removedNames.join(", ")}.`,
                  );
                }

                setErrorMessage(
                  `Prices or stock were refreshed.${details.length > 0 ? ` ${details.join(" ")}` : ""} Please review the updated total before clicking Checkout again.`,
                );
                return;
              }
            } catch {
              router.refresh();
            }
          }

          setErrorMessage(result.message);
          return;
        }

        // Clear cart ONLY after server commit succeeds
        resetPendingRequestId();
        setReceipt(result.data);
        setCart([]);
        setCashInput("");
        router.refresh();
      } catch {
        // Keep pendingRequestIdRef intact so retrying submits the exact same idempotency key
        setErrorMessage(
          "Network error during checkout. Click Checkout again to safely retry without double-charging.",
        );
      }
    });
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="mb-6 lg:mb-8">
        <h1 className="text-4xl sm:text-5xl font-bold">POS</h1>

        <p className="text-gray-500 mt-2">
          Create transactions and manage sales
        </p>
      </div>

      {(openShift || userRole === "CASHIER") && (
        <div className="mb-6">
          {openShift ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center rounded-full bg-green-600 px-2.5 py-0.5 text-xs font-semibold text-white">
                  Shift Open
                </span>
                <span>
                  Opening Cash:{" "}
                  <strong>{formatThb(openShift.openingCashMinor)}</strong>
                </span>
              </div>
              <Link
                href="/shifts"
                className="font-medium text-green-800 underline hover:text-green-950">
                Manage Shift
              </Link>
            </div>
          ) : cashierShiftMissing ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <p className="font-medium">
                No open shift. Please open a shift before checking out.
              </p>
              <Link
                href="/shifts"
                className="inline-flex items-center rounded-lg bg-amber-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-amber-700 transition">
                Open Shift
              </Link>
            </div>
          ) : null}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Product List */}
        <div className="lg:col-span-7 bg-white rounded-xl shadow p-4 sm:p-6">
          <h2 className="text-xl font-semibold mb-4">Products</h2>

          <div className="mb-4">
            <input
              ref={searchInputRef}
              type="text"
              placeholder="Search name, category, or enter SKU..."
              value={search}
              disabled={isLookingUp}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              className="w-full border rounded-lg px-4 py-3 min-h-[44px]"
            />
            {isLookingUp && (
              <p className="text-xs text-blue-600 mt-1">Looking up SKU...</p>
            )}
          </div>

          {categories.length > 1 && (
            <div
              className="flex flex-wrap gap-2 mb-5"
              role="group"
              aria-label="Filter products by category">
              {categories.map((category) => {
                const isSelected = selectedCategory === category;
                return (
                  <button
                    key={category}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedCategory(category)}
                    className={`px-3.5 py-2 min-h-[40px] rounded-full text-sm font-medium transition cursor-pointer ${
                      isSelected
                        ? "bg-blue-600 text-white shadow-sm"
                        : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                    }`}>
                    {category}
                  </button>
                );
              })}
            </div>
          )}

          {products.length === 0 ? (
            <p className="text-gray-500 text-center py-8">
              No active products available.
            </p>
          ) : filteredProducts.length === 0 ? (
            <div className="text-center py-8 space-y-3">
              <p className="text-gray-500">
                No products match your search or category filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setSelectedCategory("All");
                }}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-gray-300 text-sm font-medium text-gray-700 hover:bg-gray-50 cursor-pointer">
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {filteredProducts.map((product) => {
                const outOfStock = product.stockQty <= 0;
                const threshold =
                  product.lowStockThreshold ?? LOW_STOCK_THRESHOLD;
                const lowStock =
                  product.stockQty > 0 && product.stockQty <= threshold;
                const showUnit =
                  Boolean(product.unitName) && product.unitName !== "pcs";
                return (
                  <div
                    key={product.id}
                    onClick={() => addToCart(product)}
                    className={`border rounded-xl p-4 transition ${
                      outOfStock || isPending
                        ? "opacity-50 cursor-not-allowed bg-gray-50"
                        : "cursor-pointer hover:bg-gray-50 hover:shadow-md"
                    }`}>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-semibold text-lg">{product.name}</h3>
                      <span
                        className={`text-xs px-2 py-0.5 rounded font-medium shrink-0 ${
                          outOfStock
                            ? "bg-red-100 text-red-700"
                            : lowStock
                              ? "bg-amber-100 text-amber-800"
                              : "bg-gray-100 text-gray-600"
                        }`}>
                        {outOfStock
                          ? "Out"
                          : lowStock
                            ? `Low: ${product.stockQty}`
                            : `Stock: ${product.stockQty}`}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 mt-1">
                      <p className="text-xs text-gray-400">
                        {product.sku}
                        {showUnit ? ` · ${product.unitName}` : ""}
                      </p>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {product.isBundle && (
                          <span className="text-[11px] px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 font-medium">
                            Bundle
                          </span>
                        )}
                        <span className="text-xs text-gray-500 font-medium">
                          {product.category}
                        </span>
                      </div>
                    </div>

                    <p className="text-blue-600 font-bold mt-2">
                      {formatThb(product.priceMinor)}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Cart */}
        <div className="lg:col-span-5 bg-white rounded-xl shadow p-4 sm:p-6">
          <h2 className="text-xl font-semibold mb-4">Cart ({cart.length})</h2>

          <div className="border-b pb-4 mb-4">
            {cart.length === 0 ? (
              <p className="text-gray-500">No items selected</p>
            ) : (
              <div className="space-y-4">
                {cart.map((item) => (
                  <div key={item.id} className="border rounded-lg p-3">
                    <div className="flex justify-between items-start gap-2">
                      <div>
                        <p className="font-medium">{item.name}</p>

                        <p className="text-sm text-gray-500">
                          {formatThb(item.priceMinor)} · Max: {item.stockQty}
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => removeItem(item.id)}
                        className="text-red-500 hover:text-red-700 text-sm min-h-[40px] px-2 cursor-pointer disabled:opacity-40">
                        Remove
                      </button>
                    </div>

                    <div className="flex items-center justify-between mt-3">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          aria-label={`Decrease quantity of ${item.name}`}
                          disabled={isPending}
                          onClick={() => decreaseQty(item.id)}
                          className="w-10 h-10 rounded bg-gray-200 hover:bg-gray-300 cursor-pointer disabled:opacity-40">
                          -
                        </button>

                        <span className="font-semibold min-w-[20px] text-center">
                          {item.quantity}
                        </span>

                        <button
                          type="button"
                          aria-label={`Increase quantity of ${item.name}`}
                          disabled={isPending || item.quantity >= item.stockQty}
                          onClick={() => increaseQty(item.id)}
                          className="w-10 h-10 rounded bg-gray-200 hover:bg-gray-300 disabled:opacity-40 cursor-pointer">
                          +
                        </button>
                      </div>

                      <p className="font-semibold">
                        {formatThb(item.priceMinor * item.quantity)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <hr className="my-5" />

          <div className="space-y-2">
            <div className="flex justify-between">
              <span>Total Item</span>
              <span>{totalItems}</span>
            </div>

            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>{formatThb(subtotalMinor)}</span>
            </div>

            {pricing.discountTotalMinor > 0 && (
              <div className="flex justify-between text-sm text-green-700">
                <span>Discount</span>
                <span className="font-medium">
                  -{formatThb(pricing.discountTotalMinor)}
                </span>
              </div>
            )}

            <div className="border-t pt-3 mt-3 flex justify-between text-2xl font-bold">
              <span>{pricing.discountTotalMinor > 0 ? "Net Total" : "Total"}</span>
              <span>{formatThb(totalMinor)}</span>
            </div>
          </div>

          {/* Cash Payment Input */}
          <div className="mt-5 pt-4 border-t space-y-3">
            <div className="flex items-center justify-between">
              <label
                htmlFor="cash-received"
                className="text-sm font-medium text-gray-700">
                Cash Received (THB ฿)
              </label>
              {totalMinor > 0 && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    setErrorMessage(null);
                    resetPendingRequestId();
                    setCashInput(minorToBahtInput(totalMinor));
                  }}
                  className="text-xs text-blue-600 hover:underline cursor-pointer min-h-[32px]">
                  Exact ({formatThb(totalMinor)})
                </button>
              )}
            </div>

            <input
              id="cash-received"
              type="text"
              inputMode="decimal"
              placeholder="e.g. 500.00"
              value={cashInput}
              disabled={isPending}
              onChange={(e) => {
                setErrorMessage(null);
                resetPendingRequestId();
                setCashInput(e.target.value);
              }}
              className="w-full border rounded-lg px-3 py-2.5 min-h-[44px] text-right font-semibold"
            />

            {changePreviewMinor !== null && (
              <div className="flex justify-between text-sm">
                <span>Change</span>
                <span
                  className={
                    changePreviewMinor >= 0
                      ? "font-semibold text-green-700"
                      : "font-semibold text-red-600"
                  }>
                  {formatThb(changePreviewMinor)}
                </span>
              </div>
            )}
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mt-4 rounded-lg bg-red-50 border border-red-200 px-3 py-2.5 text-sm text-red-700">
              {errorMessage}
            </div>
          )}

          <div className="space-y-3 mt-5">
            <button
              type="button"
              disabled={isPending || cart.length === 0 || cashierShiftMissing}
              onClick={handleCheckout}
              className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white py-3 min-h-[44px] rounded-lg font-medium transition cursor-pointer disabled:cursor-not-allowed">
              {isPending ? "Processing Checkout..." : "Checkout"}
            </button>

            <button
              type="button"
              disabled={isPending || cart.length === 0}
              onClick={() => setIsClearConfirmOpen(true)}
              className="w-full bg-red-500 hover:bg-red-600 disabled:bg-red-300 text-white py-3 min-h-[44px] rounded-lg font-medium transition cursor-pointer disabled:cursor-not-allowed">
              Clear Cart
            </button>
          </div>
        </div>
      </div>

      {isClearConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="clear-cart-dialog-title"
            className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl space-y-4">
            <h3
              id="clear-cart-dialog-title"
              className="text-lg font-semibold text-gray-900">
              Clear cart?
            </h3>
            <p className="text-sm text-gray-600">
              This will remove all {totalItems} item{totalItems === 1 ? "" : "s"}{" "}
              from the current order and reset the cash received input.
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsClearConfirmOpen(false)}
                className="px-4 py-2 min-h-[40px] rounded-lg border border-gray-300 text-sm font-medium text-gray-700 hover:bg-gray-50 cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmClearCart}
                className="px-4 py-2 min-h-[40px] rounded-lg bg-red-600 text-sm font-medium text-white hover:bg-red-700 cursor-pointer">
                Confirm Clear
              </button>
            </div>
          </div>
        </div>
      )}

      {receipt && (
        <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
      )}
    </div>
  );
}
