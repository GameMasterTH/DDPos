import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import PosClient, { type PosProduct } from "@/components/pos/PosClient";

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

describe("POS receipt snapshot regression", () => {
  it("preserves receipt item count, subtotal, and total in THB after checkout clears the cart", () => {
    const { container, getByRole, getByText } = render(
      <PosClient initialProducts={SAMPLE_PRODUCTS} cashierName="cashier1" />,
    );

    // Add Chiffon Cake Pandan (฿165.00) x2 and Butter Cake Vanilla (฿185.00) x1 = ฿515.00
    const pandanCard = getByText("Chiffon Cake Pandan");
    const vanillaCard = getByText("Butter Cake Vanilla");

    fireEvent.click(pandanCard);
    fireEvent.click(pandanCard);
    fireEvent.click(vanillaCard);

    fireEvent.click(getByRole("button", { name: "Checkout" }));

    // Cart should be cleared after checkout
    expect(getByText("Cart (0)")).toBeTruthy();
    expect(getByText("No items selected")).toBeTruthy();

    // Receipt modal should preserve snapshot totals instead of reading cleared cart
    const receiptEl = container.querySelector("#receipt");
    expect(receiptEl).not.toBeNull();

    const receipt = within(receiptEl as HTMLElement);

    const totalItemRow = receipt.getByText("Total Item").parentElement;
    expect(totalItemRow).not.toBeNull();
    expect(totalItemRow?.querySelectorAll("span").length).toBe(2);
    expect(totalItemRow?.textContent).toContain("3");
    expect(totalItemRow?.textContent).not.toContain("฿");

    const subtotalRow = receipt.getByText("Subtotal").parentElement;
    expect(subtotalRow?.textContent).toContain("฿515.00");

    const totalRow = receipt.getByText("Total").parentElement;
    expect(totalRow?.textContent).toContain("฿515.00");
  });
});
