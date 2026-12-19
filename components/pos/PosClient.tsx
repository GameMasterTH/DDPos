"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatThb, minorToBahtInput, parseBahtToMinor } from "@/lib/currency";
import type { ActionResult } from "@/lib/server/errors";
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
}) => Promise<ActionResult<ReceiptDTO>>;

interface PosClientProps {
  initialProducts: PosProduct[];
  cashierName?: string;
  onCheckout?: CheckoutHandler;
}

export default function PosClient({
  initialProducts,
  onCheckout = checkoutSaleAction,
}: PosClientProps) {
  const router = useRouter();
  const [cart, setCart] = useState<CartItem[]>([]);
  const [search, setSearch] = useState("");
  const [cashInput, setCashInput] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptDTO | null>(null);
  const [isPending, startTransition] = useTransition();

  // Stable idempotency key per cart+cash attempt; reset only when payload changes or checkout succeeds
  const pendingRequestIdRef = useRef<string | null>(null);

  const resetPendingRequestId = () => {
    pendingRequestIdRef.current = null;
  };

  const filteredProducts = initialProducts.filter(
    (product) =>
      product.name.toLowerCase().includes(search.toLowerCase()) ||
      product.sku.toLowerCase().includes(search.toLowerCase()),
  );

  const addToCart = (product: PosProduct) => {
    if (product.stockQty <= 0 || isPending) {
      return;
    }

    setErrorMessage(null);
    resetPendingRequestId();

    const existing = cart.find((item) => item.id === product.id);
    if (existing) {
      if (existing.quantity >= product.stockQty) {
        return;
      }
      setCart(
        cart.map((item) =>
          item.id === product.id
            ? { ...item, quantity: item.quantity + 1 }
            : item,
        ),
      );
    } else {
      setCart([...cart, { ...product, quantity: 1 }]);
    }
  };

  const increaseQty = (id: string) => {
    if (isPending) return;
    setErrorMessage(null);
    resetPendingRequestId();
    setCart(
      cart.map((item) =>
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
    setCart(
      cart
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
    setCart(cart.filter((item) => item.id !== id));
  };

  const clearCart = () => {
    if (isPending) return;
    setErrorMessage(null);
    resetPendingRequestId();
    setCart([]);
    setCashInput("");
  };

  const totalMinor = cart.reduce(
    (sum, item) => sum + item.priceMinor * item.quantity,
    0,
  );
  const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);
  const subtotalMinor = totalMinor;

  const parsedCashMinor = cashInput.trim() ? parseBahtToMinor(cashInput) : null;
  const changePreviewMinor =
    parsedCashMinor !== null && totalMinor > 0
      ? parsedCashMinor - totalMinor
      : null;

  const handleCheckout = () => {
    if (isPending) return;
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
    };

    startTransition(async () => {
      try {
        const result = await onCheckout(payload);

        if (!result.ok) {
          setErrorMessage(result.message);
          if (result.code === "PRICE_CHANGED" || result.code === "OUT_OF_STOCK") {
            // Refresh live product prices/stock and generate a fresh key for the revised attempt
            resetPendingRequestId();
            router.refresh();
          }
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
    <div className="p-8">
      <div className="mb-8">
        <h1 className="text-5xl font-bold">POS</h1>

        <p className="text-gray-500 mt-2">
          Create transactions and manage sales
        </p>
      </div>

      <div className="grid grid-cols-12 gap-6">
        {/* Product List */}
        <div className="col-span-7 bg-white rounded-xl shadow p-6">
          <h2 className="text-xl font-semibold mb-4">Products</h2>

          <input
            type="text"
            placeholder="Search product or SKU..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full border rounded-lg px-4 py-3 mb-6"
          />

          {filteredProducts.length === 0 ? (
            <p className="text-gray-500 text-center py-8">
              No active products available.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-4">
              {filteredProducts.map((product) => {
                const outOfStock = product.stockQty <= 0;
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
                        className={`text-xs px-2 py-0.5 rounded font-medium ${
                          outOfStock
                            ? "bg-red-100 text-red-700"
                            : "bg-gray-100 text-gray-600"
                        }`}>
                        {outOfStock ? "Out" : `Stock: ${product.stockQty}`}
                      </span>
                    </div>

                    <p className="text-xs text-gray-400 mt-0.5">
                      {product.sku}
                    </p>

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
        <div className="col-span-5 bg-white rounded-xl shadow p-6">
          <h2 className="text-xl font-semibold mb-4">Cart ({cart.length})</h2>

          <div className="border-b pb-4 mb-4">
            {cart.length === 0 ? (
              <p className="text-gray-500">No items selected</p>
            ) : (
              <div className="space-y-4">
                {cart.map((item) => (
                  <div key={item.id} className="border rounded-lg p-3">
                    <div className="flex justify-between items-start">
                      <div>
                        <p className="font-medium">{item.name}</p>

                        <p className="text-sm text-gray-500">
                          {formatThb(item.priceMinor)}
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => removeItem(item.id)}
                        className="text-red-500 hover:text-red-700 text-sm cursor-pointer disabled:opacity-40">
                        Remove
                      </button>
                    </div>

                    <div className="flex items-center justify-between mt-4">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => decreaseQty(item.id)}
                          className="w-8 h-8 rounded bg-gray-200 hover:bg-gray-300 cursor-pointer disabled:opacity-40">
                          -
                        </button>

                        <span className="font-semibold">{item.quantity}</span>

                        <button
                          type="button"
                          disabled={isPending || item.quantity >= item.stockQty}
                          onClick={() => increaseQty(item.id)}
                          className="w-8 h-8 rounded bg-gray-200 hover:bg-gray-300 disabled:opacity-40 cursor-pointer">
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

            <div className="border-t pt-3 mt-3 flex justify-between text-2xl font-bold">
              <span>Total</span>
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
                  className="text-xs text-blue-600 hover:underline cursor-pointer">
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
              className="w-full border rounded-lg px-3 py-2.5 text-right font-semibold"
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
              disabled={isPending || cart.length === 0}
              onClick={handleCheckout}
              className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white py-3 rounded-lg font-medium transition cursor-pointer disabled:cursor-not-allowed">
              {isPending ? "Processing Checkout..." : "Checkout"}
            </button>

            <button
              type="button"
              disabled={isPending || cart.length === 0}
              onClick={clearCart}
              className="w-full bg-red-500 hover:bg-red-600 disabled:bg-red-300 text-white py-3 rounded-lg font-medium transition cursor-pointer disabled:cursor-not-allowed">
              Clear Cart
            </button>
          </div>
        </div>
      </div>

      {receipt && (
        <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
      )}
    </div>
  );
}
