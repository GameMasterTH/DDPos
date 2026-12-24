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

    const allChip = getByRole("button", { name: "ทั้งหมด" });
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

  it("shares physical units across direct cart lines, bundles and SKU scans", async () => {
    const cake = SAMPLE_PRODUCTS[0];
    const bundle = {
      ...SAMPLE_PRODUCTS[1], isBundle: true, stockQty: 1,
      stockParts: [{ productId: cake.id, qty: 2, available: 3 }],
    };
    const { getByText, getByRole, getByPlaceholderText } = render(
      <PosClient initialProducts={[cake, bundle]} onLookupSku={async () => ({ ok: true, data: bundle })} />,
    );
    fireEvent.click(getByText(cake.name));
    fireEvent.click(getByRole("heading", { name: cake.name }));
    fireEvent.click(getByText(bundle.name));
    expect(getByRole("alert").textContent).toContain(bundle.name);
    const search = getByPlaceholderText("ค้นหาสินค้า...");
    fireEvent.change(search, { target: { value: bundle.sku } });
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() => expect((search as HTMLInputElement).value).toBe(""));
    expect(getByText("ตะกร้าสินค้า (2)")).toBeTruthy();
  });

  it("reconciles a bundle and its direct component against one refreshed balance", async () => {
    const cake = SAMPLE_PRODUCTS[0];
    const bundle = (available: number) => ({
      ...SAMPLE_PRODUCTS[1], isBundle: true, stockQty: 1,
      stockParts: [{ productId: cake.id, qty: 2, available }],
    });
    const { getByText, getByRole, getByLabelText } = render(
      <PosClient
        initialProducts={[cake, bundle(3)]}
        onCheckout={async () => ({ ok: false, code: "OUT_OF_STOCK", message: "stock changed" })}
        onRefreshProducts={async () => ({ ok: true, data: [{ ...cake, stockQty: 2 }, bundle(2)] })}
      />,
    );
    fireEvent.click(getByText(bundle(3).name));
    fireEvent.click(getByText(cake.name));
    expect(getByRole("button", { name: "เพิ่มจำนวน " + cake.name }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(getByRole("button", { name: "ชำระเงิน (Checkout)" }));
    fireEvent.change(getByLabelText("รับเงินสด (บาท ฿)"), { target: { value: "300" } });
    fireEvent.click(getByRole("button", { name: /ยืนยันการชำระเงิน/ }));
    await waitFor(() => expect(getByRole("alert").textContent).toContain(cake.name));
    expect(getByText("ตะกร้าสินค้า (1)")).toBeTruthy();
    expect(getByText("ยอดสุทธิที่ต้องชำระ").parentElement?.textContent).toContain("฿120.00");
  });
  it("renders low stock and out-of-stock badges", () => {
    const { getByText } = render(
      <PosClient initialProducts={SAMPLE_PRODUCTS} />,
    );

    expect(getByText("ใกล้หมด 3 ชิ้น")).toBeTruthy();
    expect(getByText("สินค้าหมด")).toBeTruthy();
    expect(getByText("พร้อมขาย 10 ชิ้น")).toBeTruthy();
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

    const searchInput = getByPlaceholderText("ค้นหาสินค้า...");

    // 1st scan -> qty 1
    fireEvent.change(searchInput, { target: { value: "MC-001" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    await waitFor(() => {
      expect(getByText("ตะกร้าสินค้า (1)")).toBeTruthy();
    });
    expect((searchInput as HTMLInputElement).value).toBe("");

    // 2nd scan -> qty 2
    fireEvent.change(searchInput, { target: { value: "MC-001" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    await waitFor(() => {
      expect(getByText("ตะกร้าสินค้า (2)")).toBeTruthy();
    });

    // 3rd scan -> blocked at stockQty 2
    fireEvent.change(searchInput, { target: { value: "MC-001" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    await waitFor(() => {
      expect(getByRole("alert").textContent).toContain(
        'ไม่สามารถเพิ่ม "Chiffon Cake Pandan" ได้: คงเหลือในสต็อก 2 ชิ้น',
      );
    });
    expect(getByText("ตะกร้าสินค้า (2)")).toBeTruthy();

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
      expect(getByText("ตะกร้าสินค้า (2)")).toBeTruthy();
    }
  });

  it("opens Clear Cart confirmation modal and respects Cancel vs Confirm Clear", () => {
    const { getByRole, getByText, queryByRole } = render(
      <PosClient initialProducts={SAMPLE_PRODUCTS} />,
    );

    fireEvent.click(getByText("Fudge Brownie"));
    expect(getByText("ตะกร้าสินค้า (1)")).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "ล้างตะกร้า" }));
    expect(getByRole("dialog")).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "ยกเลิก" }));
    expect(queryByRole("dialog")).toBeNull();
    expect(getByText("ตะกร้าสินค้า (1)")).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "ล้างตะกร้า" }));
    expect(getByRole("dialog")).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "ยืนยันล้างตะกร้า" }));
    expect(queryByRole("dialog")).toBeNull();
    expect(getByText("ตะกร้าสินค้า (0)")).toBeTruthy();
    expect(getByText("ยังไม่มีสินค้าในตะกร้า")).toBeTruthy();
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
    fireEvent.click(getByRole("button", { name: "ชำระเงิน (Checkout)" }));

    fireEvent.change(getByLabelText("รับเงินสด (บาท ฿)"), {
      target: { value: "200" },
    });

    fireEvent.click(getByRole("button", { name: /ยืนยันการชำระเงิน/ }));

    await waitFor(() => {
      expect(mockRefreshProducts).toHaveBeenCalledTimes(1);
    });
    expect(getByRole("alert").textContent).toContain(
      "ราคาหรือสต็อกสินค้ามีการเปลี่ยนแปลง",
    );
    expect(getByText("ยอดสุทธิที่ต้องชำระ").parentElement?.textContent).toContain(
      "฿175.00",
    );

    // Wait for transition to settle so Confirm Payment button is re-enabled
    const retryButton = await waitFor(() =>
      getByRole("button", { name: /ยืนยันการชำระเงิน/ }),
    );
    fireEvent.click(retryButton);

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

  it("shows promotion status from authoritative activePromotions prop and has no Cashier/Manager mode switch", () => {
    const { getByText, queryByRole, queryByText } = render(
      <PosClient
        initialProducts={SAMPLE_PRODUCTS}
        activePromotions={[
          {
            id: "promo-1",
            name: "ลด 10% เมื่อซื้อบราวนี่",
            type: "PERCENT_DISCOUNT",
            productId: "prod-2",
            buyQty: null,
            freeQty: null,
            discountBps: 1000,
            maxApplications: null,
            version: 1,
            active: true,
            startsAt: null,
            endsAt: null,
          },
        ]}
      />,
    );

    // No Cashier/Manager switcher
    expect(queryByRole("button", { name: "Cashier" })).toBeNull();
    expect(queryByRole("button", { name: "Manager" })).toBeNull();
    expect(queryByText("โหมดการใช้งาน:")).toBeNull();

    // Initially ineligible
    expect(getByText("ลด 10% เมื่อซื้อบราวนี่")).toBeTruthy();
    expect(getByText("ยังไม่เข้าเงื่อนไข")).toBeTruthy();

    // Adding eligible product applies the discount
    fireEvent.click(getByText("Fudge Brownie"));
    expect(getByText("โปรโมชั่นที่ใช้งานอยู่")).toBeTruthy();
    expect(getByText("ส่วนลดโปรโมชั่น")).toBeTruthy();
    expect(getByText("ยอดสุทธิ").parentElement?.textContent).toContain("฿108.00");
  });

  it("clears search with Escape and resets empty filter state", () => {
    const { getByPlaceholderText, getByRole, getByText } = render(
      <PosClient initialProducts={SAMPLE_PRODUCTS} />,
    );

    const searchInput = getByPlaceholderText(
      "ค้นหาสินค้า...",
    ) as HTMLInputElement;
    searchInput.focus();
    fireEvent.change(searchInput, { target: { value: "ไม่มีสินค้านี้" } });
    expect(
      getByText("ไม่พบสินค้าที่ตรงกับคำค้นหาหรือหมวดหมู่ที่เลือก"),
    ).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "ล้างตัวกรอง" }));
    expect(searchInput.value).toBe("");
    expect(getByRole("heading", { name: "Chiffon Cake Pandan" })).toBeTruthy();

    searchInput.focus();
    fireEvent.change(searchInput, { target: { value: "Fudge" } });
    fireEvent.keyDown(searchInput, { key: "Escape" });
    expect(searchInput.value).toBe("");
  });

  it("paginates products at 8 per page and resets to page 1 on search or category change", () => {
    const manyProducts: PosProduct[] = Array.from({ length: 10 }, (_, i) => ({
      id: `prod-${i + 1}`,
      sku: `SKU-${String(i + 1).padStart(3, "0")}`,
      name: `Product ${i + 1}`,
      category: i < 5 ? "Cake" : "Drinks",
      priceMinor: 10000 + i * 100,
      stockQty: 10,
    }));

    const { getByLabelText, getByPlaceholderText, getByRole, queryByRole } =
      render(<PosClient initialProducts={manyProducts} />);

    // Page 1 shows Product 1..8 only
    expect(getByRole("heading", { name: "Product 1" })).toBeTruthy();
    expect(getByRole("heading", { name: "Product 8" })).toBeTruthy();
    expect(queryByRole("heading", { name: "Product 9" })).toBeNull();
    expect(queryByRole("heading", { name: "Product 10" })).toBeNull();

    // Navigate to page 2
    fireEvent.click(getByLabelText("หน้าถัดไป"));
    expect(getByRole("heading", { name: "Product 9" })).toBeTruthy();
    expect(getByRole("heading", { name: "Product 10" })).toBeTruthy();
    expect(queryByRole("heading", { name: "Product 1" })).toBeNull();

    // Changing category resets to page 1
    fireEvent.click(getByRole("button", { name: "Cake" }));
    expect(getByRole("heading", { name: "Product 1" })).toBeTruthy();
    expect(queryByRole("heading", { name: "Product 9" })).toBeNull();

    // Back to All, go to page 2, then search resets to page 1
    fireEvent.click(getByRole("button", { name: "ทั้งหมด" }));
    fireEvent.click(getByLabelText("หน้า 2"));
    expect(getByRole("heading", { name: "Product 9" })).toBeTruthy();

    fireEvent.change(getByPlaceholderText("ค้นหาสินค้า..."), {
      target: { value: "Product 1" },
    });
    expect(getByRole("heading", { name: "Product 1" })).toBeTruthy();
  });

  it("opens Checkout Modal with numeric keypad, exact amount, real-time change, and preserves cart on close", () => {
    const { getByLabelText, getByRole, getByText, queryByRole } = render(
      <PosClient initialProducts={SAMPLE_PRODUCTS} />,
    );

    fireEvent.click(getByText("Chiffon Cake Pandan")); // 150.00
    expect(getByText("ตะกร้าสินค้า (1)")).toBeTruthy();

    // Open Checkout Modal
    fireEvent.click(getByRole("button", { name: "ชำระเงิน (Checkout)" }));
    expect(getByRole("dialog")).toBeTruthy();

    const confirmBtn = getByRole("button", {
      name: /ยืนยันการชำระเงิน/,
    }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);

    // Use numeric keypad to type 200
    fireEvent.click(getByRole("button", { name: "2" }));
    fireEvent.click(getByRole("button", { name: "0" }));
    fireEvent.click(getByRole("button", { name: "0" }));
    expect((getByLabelText("รับเงินสด (บาท ฿)") as HTMLInputElement).value).toBe(
      "200",
    );
    expect(getByText("เงินทอน").parentElement?.textContent).toContain("฿50.00");
    expect(confirmBtn.disabled).toBe(false);

    // Backspace removes last digit -> 20 (insufficient)
    fireEvent.click(getByLabelText("ลบตัวเลข"));
    expect((getByLabelText("รับเงินสด (บาท ฿)") as HTMLInputElement).value).toBe(
      "20",
    );
    expect(confirmBtn.disabled).toBe(true);

    // Exact amount button sets 150.00 -> change 0.00
    fireEvent.click(getByRole("button", { name: /รับเงินพอดี/ }));
    expect((getByLabelText("รับเงินสด (บาท ฿)") as HTMLInputElement).value).toBe(
      "150.00",
    );
    expect(getByText("เงินทอน").parentElement?.textContent).toContain("฿0.00");
    expect(confirmBtn.disabled).toBe(false);

    // Closing modal preserves cart
    fireEvent.click(getByLabelText("ปิดหน้าต่างชำระเงิน"));
    expect(queryByRole("dialog")).toBeNull();
    expect(getByText("ตะกร้าสินค้า (1)")).toBeTruthy();
  });
});
