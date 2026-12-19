import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import PosClient, { type PosProduct } from "@/components/pos/PosClient";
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

    fireEvent.change(getByLabelText("Cash Received (THB ฿)"), {
      target: { value: "600" },
    });

    fireEvent.click(getByRole("button", { name: "Checkout" }));

    await waitFor(() => {
      expect(container.querySelector("#receipt")).not.toBeNull();
    });

    expect(mockCheckout).toHaveBeenCalledTimes(1);
    expect(getByText("Cart (0)")).toBeTruthy();
    expect(getByText("No items selected")).toBeTruthy();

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
