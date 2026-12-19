"use client";

import { useState } from "react";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb } from "@/lib/currency";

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

type Receipt = {
  invoice: string;
  date: string;
  cashier: string;
  items: CartItem[];
  totalItems: number;
  subtotalMinor: number;
  totalMinor: number;
};

interface PosClientProps {
  initialProducts: PosProduct[];
  cashierName?: string;
}

export default function PosClient({
  initialProducts,
  cashierName = "Cashier",
}: PosClientProps) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [search, setSearch] = useState("");

  const [showReceipt, setShowReceipt] = useState(false);

  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const filteredProducts = initialProducts.filter(
    (product) =>
      product.name.toLowerCase().includes(search.toLowerCase()) ||
      product.sku.toLowerCase().includes(search.toLowerCase()),
  );

  const addToCart = (product: PosProduct) => {
    if (product.stockQty <= 0) {
      return;
    }

    const existing = cart.find((item) => item.id === product.id);

    if (existing) {
      if (existing.quantity >= product.stockQty) {
        return;
      }
      setCart(
        cart.map((item) =>
          item.id === product.id
            ? {
                ...item,
                quantity: item.quantity + 1,
              }
            : item,
        ),
      );
    } else {
      setCart([
        ...cart,
        {
          ...product,
          quantity: 1,
        },
      ]);
    }
  };

  const increaseQty = (id: string) => {
    setCart(
      cart.map((item) =>
        item.id === id && item.quantity < item.stockQty
          ? {
              ...item,
              quantity: item.quantity + 1,
            }
          : item,
      ),
    );
  };

  const decreaseQty = (id: string) => {
    setCart(
      cart
        .map((item) =>
          item.id === id
            ? {
                ...item,
                quantity: item.quantity - 1,
              }
            : item,
        )
        .filter((item) => item.quantity > 0),
    );
  };

  const removeItem = (id: string) => {
    setCart(cart.filter((item) => item.id !== id));
  };

  const clearCart = () => {
    setCart([]);
  };

  const totalMinor = cart.reduce(
    (sum, item) => sum + item.priceMinor * item.quantity,
    0,
  );

  const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);

  const subtotalMinor = totalMinor;

  const checkout = () => {
    if (cart.length === 0) {
      alert("Cart is empty");
      return;
    }

    const invoice = `INV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const date = new Date().toLocaleString(DEFAULT_LOCALE, {
      timeZone: DEFAULT_TIMEZONE,
    });

    setReceipt({
      invoice,
      date,
      cashier: cashierName,
      items: cart.map((item) => ({ ...item })),
      totalItems,
      subtotalMinor,
      totalMinor,
    });

    setShowReceipt(true);

    setCart([]);
  };

  const closeReceipt = () => {
    setShowReceipt(false);
    setReceipt(null);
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
                      outOfStock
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
                        onClick={() => removeItem(item.id)}
                        className="text-red-500 hover:text-red-700 text-sm cursor-pointer">
                        Remove
                      </button>
                    </div>

                    <div className="flex items-center justify-between mt-4">
                      <div className="flex items-center gap-3">
                        <button
                          onClick={() => decreaseQty(item.id)}
                          className="w-8 h-8 rounded bg-gray-200 hover:bg-gray-300 cursor-pointer">
                          -
                        </button>

                        <span className="font-semibold">{item.quantity}</span>

                        <button
                          onClick={() => increaseQty(item.id)}
                          disabled={item.quantity >= item.stockQty}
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

          <hr className="my-6" />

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

          <div className="space-y-3 mt-6">
            <button
              onClick={checkout}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white py-3 rounded-lg transition cursor-pointer">
              Checkout
            </button>

            <button
              onClick={clearCart}
              className="w-full bg-red-500 hover:bg-red-600 text-white py-3 rounded-lg transition cursor-pointer">
              Clear Cart
            </button>
          </div>
        </div>
      </div>

      {showReceipt && receipt && (
        <div className="print-overlay fixed inset-0 bg-black/50 flex items-center justify-center overflow-y-auto p-6 z-50">
          <div
            id="receipt"
            className="bg-white rounded-xl shadow-xl w-full max-w-lg my-10 max-h-[90vh] overflow-y-auto p-6">
            <div className="text-center border-b pb-4 mb-5">
              <h2 className="text-3xl font-bold">Marvelle Cake</h2>

              <p className="text-gray-500">Bakery & Cake Shop</p>

              <p className="text-gray-400 text-sm mt-1">Transaction Receipt</p>
            </div>

            <div className="space-y-1 text-sm">
              <p>
                <strong>Invoice :</strong> {receipt.invoice}
              </p>

              <p>
                <strong>Date :</strong> {receipt.date}
              </p>

              <p>
                <strong>Cashier :</strong> {receipt.cashier}
              </p>

              <p>
                <strong>Payment :</strong> Cash
              </p>
            </div>

            <hr className="my-5" />

            <div className="space-y-3">
              {receipt.items.map((item) => (
                <div key={item.id} className="flex justify-between">
                  <div>
                    <p className="font-medium">{item.name}</p>

                    <p className="text-sm text-gray-500">
                      {item.quantity} × {formatThb(item.priceMinor)}
                    </p>
                  </div>

                  <p className="font-semibold">
                    {formatThb(item.priceMinor * item.quantity)}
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
            </div>

            <div className="border-t mt-6 pt-6">
              <div className="text-center text-sm text-gray-500">
                <p>Thank you for shopping at Marvelle Cake</p>
                <p>Freshly Baked with Love ❤️</p>
              </div>

              <div className="mt-5 border-t pt-3 text-center text-xs text-gray-500">
                www.marvellecake.com
              </div>
            </div>

            <div className="flex gap-3 mt-6 no-print">
              <button
                onClick={() => window.print()}
                className="flex-1 bg-green-600 hover:bg-green-700 text-white py-3 rounded-lg font-semibold transition cursor-pointer">
                🖨 Print Receipt
              </button>

              <button
                onClick={closeReceipt}
                className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-3 rounded-lg font-semibold transition cursor-pointer">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
