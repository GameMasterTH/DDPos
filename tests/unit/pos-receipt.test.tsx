import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import PosClient from "@/components/pos/PosClient";

afterEach(() => {
  cleanup();
});

describe("POS receipt snapshot regression", () => {
  it("preserves receipt item count, subtotal, and total after checkout clears the cart", () => {
    const { container, getByRole, getByText } = render(<PosClient />);

    // Add Chiffon Cake Pandan (65.000) x2 and Butter Cake Vanilla (75.000) x1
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
    expect(totalItemRow?.textContent).not.toContain("Rp");

    const subtotalRow = receipt.getByText("Subtotal").parentElement;
    expect(subtotalRow?.textContent).toContain("Rp 205.000");

    const totalRow = receipt.getByText("Total").parentElement;
    expect(totalRow?.textContent).toContain("Rp 205.000");
  });
});
