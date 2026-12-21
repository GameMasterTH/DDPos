import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import PosClient, { type PosProduct } from "@/components/pos/PosClient";
import ReceiptModal from "@/components/pos/ReceiptModal";
import { formatThb } from "@/lib/currency";
import type { ActionResult } from "@/lib/server/errors";
import type { ReceiptDTO } from "@/modules/sales/service";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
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
  window.localStorage.clear();
});

const SAMPLE_PRODUCTS: PosProduct[] = [
  {
    id: "prod-1",
    sku: "MC-001",
    name: "Chiffon Cake Pandan",
    category: "Cake",
    priceMinor: 16500, // ฿165.00
    stockQty: 10,
  },
  {
    id: "prod-2",
    sku: "MC-002",
    name: "Butter Cake Vanilla",
    category: "Cake",
    priceMinor: 18500, // ฿185.00
    stockQty: 8,
  },
];

describe("POS immutable receipt regression", () => {
  it("clears cart only after server checkout succeeds and renders immutable receipt totals, cash, and change", async () => {
    const mockCheckout = vi.fn(
      async (): Promise<ActionResult<ReceiptDTO>> => ({
        ok: true,
        data: {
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
              unitPriceMinor: 16500,
              qty: 2,
              lineTotalMinor: 33000,
            },
            {
              id: "si-2",
              productId: "prod-2",
              skuSnapshot: "MC-002",
              nameSnapshot: "Butter Cake Vanilla",
              unitPriceMinor: 18500,
              qty: 1,
              lineTotalMinor: 18500,
            },
          ],
          totalItems: 3,
          subtotalMinor: 51500,
          totalMinor: 51500,
          payment: {
            method: "CASH",
            amountMinor: 51500,
            receivedMinor: 60000,
            changeMinor: 8500,
          },
          voidedAt: null,
          voidReason: null,
        },
      }),
    );

    const { container, getByLabelText, getByRole, getByText } = render(
      <PosClient
        initialProducts={SAMPLE_PRODUCTS}
        onCheckout={mockCheckout}
      />,
    );

    const pandanCard = getByText("Chiffon Cake Pandan");
    const vanillaCard = getByText("Butter Cake Vanilla");

    fireEvent.click(pandanCard);
    fireEvent.click(pandanCard);
    fireEvent.click(vanillaCard);

    fireEvent.click(getByRole("button", { name: "ชำระเงิน (Checkout)" }));
    fireEvent.change(getByLabelText("รับเงินสด (บาท ฿)"), {
      target: { value: "600" },
    });

    fireEvent.click(getByRole("button", { name: /ยืนยันการชำระเงิน/ }));

    await waitFor(() => {
      expect(container.querySelector("#receipt")).not.toBeNull();
    });

    expect(mockCheckout).toHaveBeenCalledTimes(1);
    expect(getByText("ตะกร้าสินค้า (0)")).toBeTruthy();
    expect(getByText("ยังไม่มีสินค้าในตะกร้า")).toBeTruthy();

    const receiptEl = container.querySelector("#receipt") as HTMLElement;
    const receipt = within(receiptEl);

    const totalItemRow = receipt.getByText("Total Item").parentElement;
    expect(totalItemRow?.querySelectorAll("span").length).toBe(2);
    expect(totalItemRow?.textContent).toContain("3");
    expect(totalItemRow?.textContent).not.toContain("฿");

    expect(receipt.getByText("Subtotal").parentElement?.textContent).toContain(
      "฿515.00",
    );
    expect(receipt.getByText("Total").parentElement?.textContent).toContain(
      "฿515.00",
    );
    expect(
      receipt.getByText("Cash Received").parentElement?.textContent,
    ).toContain("฿600.00");
    expect(receipt.getByText("Change").parentElement?.textContent).toContain(
      "฿85.00",
    );
  });
});

function buildReceipt(itemCount: number): ReceiptDTO {
  const items = Array.from({ length: itemCount }, (_, idx) => {
    const index = idx + 1;
    const unitPriceMinor = 10000 + (idx % 5) * 1500;
    const qty = (idx % 3) + 1;
    return {
      id: `si-${index}`,
      productId: `prod-${index}`,
      skuSnapshot: `MC-THAI-LONG-SKU-${String(index).padStart(4, "0")}-SPECIAL-EDITION`,
      nameSnapshot: `เค้กใบเตยชิฟฟ่อน สูตรพิเศษ #${index}`,
      unitPriceMinor,
      qty,
      lineTotalMinor: unitPriceMinor * qty,
    };
  });

  const totalItems = items.reduce((sum, item) => sum + item.qty, 0);
  const subtotalMinor = items.reduce(
    (sum, item) => sum + item.lineTotalMinor,
    0,
  );

  return {
    saleId: `sale-${itemCount}`,
    invoiceNo: `INV-20261220-${itemCount}`,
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
    items,
    totalItems,
    subtotalMinor,
    totalMinor: subtotalMinor,
    payment: {
      method: "CASH",
      amountMinor: subtotalMinor,
      receivedMinor: subtotalMinor + 10000,
      changeMinor: 10000,
    },
    voidedAt: null,
    voidReason: null,
  };
}

describe("ReceiptModal reprint, paper size, and stress rendering", () => {
  it("displays สำเนา only when isReprint is true", () => {
    const receiptData = buildReceipt(1);

    const { container, unmount } = render(
      <ReceiptModal receipt={receiptData} onClose={vi.fn()} isReprint={true} />,
    );
    const reprintEl = container.querySelector("#receipt") as HTMLElement;
    expect(reprintEl.textContent).toContain("สำเนา");
    unmount();

    const { container: cFalse, unmount: unmountFalse } = render(
      <ReceiptModal
        receipt={receiptData}
        onClose={vi.fn()}
        isReprint={false}
      />,
    );
    expect(cFalse.querySelector("#receipt")?.textContent).not.toContain(
      "สำเนา",
    );
    unmountFalse();

    const { container: cOmitted } = render(
      <ReceiptModal receipt={receiptData} onClose={vi.fn()} />,
    );
    expect(cOmitted.querySelector("#receipt")?.textContent).not.toContain(
      "สำเนา",
    );
  });

  it("defaults to A4, switches between 80mm and 58mm, shows thermal note, and persists in localStorage", () => {
    const receiptData = buildReceipt(1);

    const { container, getByRole, unmount } = render(
      <ReceiptModal receipt={receiptData} onClose={vi.fn()} />,
    );
    const receiptEl = container.querySelector("#receipt") as HTMLElement;
    expect(receiptEl.getAttribute("data-paper-size")).toBe("A4");

    fireEvent.click(getByRole("button", { name: "80mm" }));
    expect(receiptEl.getAttribute("data-paper-size")).toBe("80mm");
    expect(window.localStorage.getItem("ddpos_receipt_paper_size")).toBe(
      "80mm",
    );
    expect(receiptEl.textContent).toMatch(/thermal/i);

    fireEvent.click(getByRole("button", { name: "58mm" }));
    expect(receiptEl.getAttribute("data-paper-size")).toBe("58mm");
    expect(window.localStorage.getItem("ddpos_receipt_paper_size")).toBe(
      "58mm",
    );

    unmount();

    const { container: remounted } = render(
      <ReceiptModal receipt={receiptData} onClose={vi.fn()} />,
    );
    expect(
      remounted.querySelector("#receipt")?.getAttribute("data-paper-size"),
    ).toBe("58mm");
  });

  it.each([1, 20, 100])(
    "renders %i Thai-named items with long SKUs and matching totals",
    (itemCount) => {
      const receiptData = buildReceipt(itemCount);

      const { container } = render(
        <ReceiptModal receipt={receiptData} onClose={vi.fn()} />,
      );
      const receiptEl = container.querySelector("#receipt") as HTMLElement;
      const receipt = within(receiptEl);

      expect(receiptEl.querySelectorAll(".receipt-item")).toHaveLength(
        itemCount,
      );
      expect(receiptEl.textContent).toContain("เค้กใบเตยชิฟฟ่อน สูตรพิเศษ #1");
      expect(receiptEl.textContent).toContain(
        `เค้กใบเตยชิฟฟ่อน สูตรพิเศษ #${itemCount}`,
      );

      const totalItemRow = receipt.getByText("Total Item").parentElement;
      expect(totalItemRow?.textContent).toContain(
        String(receiptData.totalItems),
      );

      expect(receipt.getByText("Subtotal").parentElement?.textContent).toContain(
        formatThb(receiptData.subtotalMinor),
      );
      expect(receipt.getByText("Total").parentElement?.textContent).toContain(
        formatThb(receiptData.totalMinor),
      );
    },
  );
});
