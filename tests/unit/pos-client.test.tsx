import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import PosClient, { type PosProduct } from "@/components/pos/PosClient";
import type { ActionResult } from "@/lib/server/errors";
import type { ReceiptDTO } from "@/modules/sales/service";

const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: mockRefresh,
  }),
}));

vi.mock("@/modules/sales/actions", () => ({
  checkoutSaleAction: vi.fn(),
}));

vi.mock("@/modules/products/actions", () => ({
  lookupPosProductBySkuAction: vi.fn(),
  listActiveProductsForPosAction: vi.fn(),
}));

afterEach(() => {
  cleanup();
  mockRefresh.mockReset();
});

const SAMPLE_PRODUCTS: PosProduct[] = [
  {
    id: "prod-1",
    sku: "MC-001",
    name: "Chiffon Cake Pandan",
    category: "Cake",
    priceMinor: 15000,
    stockQty: 3,
  },
  {
    id: "prod-2",
    sku: "MC-002",
    name: "Fudge Brownie",
    category: "Brownies",
    priceMinor: 12000,
    stockQty: 10,
  },
  {
    id: "prod-3",
    sku: "MC-003",
    name: "Sold Out Cheesecake",
    category: "Cake",
    priceMinor: 18000,
    stockQty: 0,
  },
];

function buildReceipt(totalMinor: number, cashMinor: number): ReceiptDTO {
  return {
    saleId: "sale-1",
    invoiceNo: "INV-20261220-TEST",
    createdAt: "2026-12-19T17:15:00.000Z",
    status: "COMPLETED",
    currency: "THB",
    cashierName: "cashier1",
    storeSnapshot: {
      storeName: "Marvelle Cake",
      address: "Bangkok",
      contact: "02-000-0000",
      receiptFooter: "Thank you for shopping at Marvelle Cake",
    },
    items: [
      {
        id: "si-1",
        productId: "prod-1",
        skuSnapshot: "MC-001",
        nameSnapshot: "Chiffon Cake Pandan",
        unitPriceMinor: totalMinor,
        qty: 1,
        lineTotalMinor: totalMinor,
      },
    ],
    totalItems: 1,
    subtotalMinor: totalMinor,
    totalMinor,
    payment: {
      method: "CASH",
      amountMinor: totalMinor,
      receivedMinor: cashMinor,
      changeMinor: cashMinor - totalMinor,
    },
    voidedAt: null,
    voidReason: null,
  };
}

describe("PosClient", () => {
  it("filters products with category chips and updates aria-pressed", () => {
    const { getByRole, queryByRole } = render(
      <PosClient initialProducts={SAMPLE_PRODUCTS} />,
    );

    const allChip = getByRole("button", { name: "All" });
    const cakeChip = getByRole("button", { name: "Cake" });
    const browniesChip = getByRole("button", { name: "Brownies" });

    expect(allChip.getAttribute("aria-pressed")).toBe("true");
    expect(cakeChip.getAttribute("aria-pressed")).toBe("false");
    expect(browniesChip.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(browniesChip);

    expect(browniesChip.getAttribute("aria-pressed")).toBe("true");
    expect(allChip.getAttribute("aria-pressed")).toBe("false");
    expect(getByRole("heading", { name: "Fudge Brownie" })).toBeTruthy();
    expect(queryByRole("heading", { name: "Chiffon Cake Pandan" })).toBeNull();

    fireEvent.click(cakeChip);

    expect(cakeChip.getAttribute("aria-pressed")).toBe("true");
    expect(getByRole("heading", { name: "Chiffon Cake Pandan" })).toBeTruthy();
    expect(queryByRole("heading", { name: "Fudge Brownie" })).toBeNull();

    fireEvent.click(allChip);

    expect(allChip.getAttribute("aria-pressed")).toBe("true");
    expect(getByRole("heading", { name: "Chiffon Cake Pandan" })).toBeTruthy();
    expect(getByRole("heading", { name: "Fudge Brownie" })).toBeTruthy();
  });

  it("renders low stock and out-of-stock badges", () => {
    const { getByText } = render(
      <PosClient initialProducts={SAMPLE_PRODUCTS} />,
    );

    expect(getByText("Low: 3")).toBeTruthy();
    expect(getByText("Out")).toBeTruthy();
    expect(getByText("Stock: 10")).toBeTruthy();
  });

  it("supports Enter SKU lookup, enforces stock limit, and ignores error lookups without mutating cart", async () => {
    const limitedCake: PosProduct = {
      id: "prod-1",
      sku: "MC-001",
      name: "Chiffon Cake Pandan",
      category: "Cake",
      priceMinor: 15000,
      stockQty: 2,
    };

    const mockLookup = vi.fn(
      async (sku: string): Promise<ActionResult<PosProduct>> => {
        if (sku === "MC-001") {
          return { ok: true, data: limitedCake };
        }
        if (sku === "MC-MISSING") {
          return {
            ok: false,
            code: "NOT_FOUND",
            message: 'No product found for SKU "MC-MISSING".',
          };
        }
        if (sku === "MC-INACT") {
          return {
            ok: false,
            code: "CONFLICT",
            message: 'Product "MC-INACT" is inactive.',
          };
        }
        return {
          ok: false,
          code: "OUT_OF_STOCK",
          message: 'Product "MC-OOS" is out of stock.',
        };
      },
    );

    const { getByPlaceholderText, getByRole, getByText } = render(
      <PosClient initialProducts={SAMPLE_PRODUCTS} onLookupSku={mockLookup} />,
    );

    const searchInput = getByPlaceholderText(
      "Search name, category, or enter SKU...",
    );

    // 1st scan -> qty 1
    fireEvent.change(searchInput, { target: { value: "MC-001" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    await waitFor(() => {
      expect(getByText("Cart (1)")).toBeTruthy();
    });
    expect((searchInput as HTMLInputElement).value).toBe("");

    // 2nd scan -> qty 2
    fireEvent.change(searchInput, { target: { value: "MC-001" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    await waitFor(() => {
      expect(getByText("Total Item").parentElement?.textContent).toContain("2");
    });

    // 3rd scan -> blocked at stockQty 2
    fireEvent.change(searchInput, { target: { value: "MC-001" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    await waitFor(() => {
      expect(getByRole("alert").textContent).toContain(
        'Cannot add more "Chiffon Cake Pandan": only 2 in stock.',
      );
    });
    expect(getByText("Total Item").parentElement?.textContent).toContain("2");

    // NOT_FOUND, CONFLICT, OUT_OF_STOCK do not mutate cart
    for (const [badSku, expectedText] of [
      ["MC-MISSING", 'No product found for SKU "MC-MISSING".'],
      ["MC-INACT", 'Product "MC-INACT" is inactive.'],
      ["MC-OOS", 'Product "MC-OOS" is out of stock.'],
    ] as const) {
      fireEvent.change(searchInput, { target: { value: badSku } });
      fireEvent.keyDown(searchInput, { key: "Enter" });
      await waitFor(() => {
        expect(getByRole("alert").textContent).toContain(expectedText);
      });
      expect(getByText("Cart (1)")).toBeTruthy();
      expect(getByText("Total Item").parentElement?.textContent).toContain("2");
    }
  });

  it("opens Clear Cart confirmation modal and respects Cancel vs Confirm Clear", () => {
    const { getByRole, getByText, queryByRole } = render(
      <PosClient initialProducts={SAMPLE_PRODUCTS} />,
    );

    fireEvent.click(getByText("Fudge Brownie"));
    expect(getByText("Cart (1)")).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "Clear Cart" }));
    expect(getByRole("dialog")).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "Cancel" }));
    expect(queryByRole("dialog")).toBeNull();
    expect(getByText("Cart (1)")).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "Clear Cart" }));
    expect(getByRole("dialog")).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "Confirm Clear" }));
    expect(queryByRole("dialog")).toBeNull();
    expect(getByText("Cart (0)")).toBeTruthy();
    expect(getByText("No items selected")).toBeTruthy();
  });

  it("recovers from PRICE_CHANGED by refreshing products, updating cart price, and using a new requestId", async () => {
    const requestIds: string[] = [];
    const mockCheckout = vi.fn(
      async (input: {
        requestId: string;
        items: Array<{
          productId: string;
          qty: number;
          expectedPriceMinor: number;
        }>;
        cashReceivedMinor: number;
      }): Promise<ActionResult<ReceiptDTO>> => {
        requestIds.push(input.requestId);
        if (requestIds.length === 1) {
          return {
            ok: false,
            code: "PRICE_CHANGED",
            message: "Price changed on server.",
          };
        }
        return {
          ok: true,
          data: buildReceipt(17500, 20000),
        };
      },
    );

    const mockRefreshProducts = vi.fn(
      async (): Promise<ActionResult<PosProduct[]>> => ({
        ok: true,
        data: [
          {
            ...SAMPLE_PRODUCTS[0],
            priceMinor: 17500, // updated from 15000 -> 17500
          },
          SAMPLE_PRODUCTS[1],
          SAMPLE_PRODUCTS[2],
        ],
      }),
    );

    const { container, getByLabelText, getByRole, getByText } = render(
      <PosClient
        initialProducts={SAMPLE_PRODUCTS}
        onCheckout={mockCheckout}
        onRefreshProducts={mockRefreshProducts}
      />,
    );

    fireEvent.click(getByText("Chiffon Cake Pandan"));
    fireEvent.change(getByLabelText("Cash Received (THB ฿)"), {
      target: { value: "200" },
    });

    fireEvent.click(getByRole("button", { name: "Checkout" }));

    await waitFor(() => {
      expect(mockRefreshProducts).toHaveBeenCalledTimes(1);
    });
    expect(getByRole("alert").textContent).toContain(
      "Prices or stock were refreshed.",
    );
    expect(getByText("Total").parentElement?.textContent).toContain("฿175.00");

    // Retry checkout -> should send updated price and a fresh requestId
    fireEvent.click(getByRole("button", { name: "Checkout" }));

    await waitFor(() => {
      expect(container.querySelector("#receipt")).not.toBeNull();
    });

    expect(mockCheckout).toHaveBeenCalledTimes(2);
    expect(requestIds[0]).toBeTruthy();
    expect(requestIds[1]).toBeTruthy();
    expect(requestIds[1]).not.toBe(requestIds[0]);
    expect(mockCheckout.mock.calls[1][0].items[0].expectedPriceMinor).toBe(
      17500,
    );
  });
});
