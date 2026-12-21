import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ProductsClient from "@/components/products/ProductsClient";
import type { ProductDTO, ProductListResult } from "@/modules/products/service";

const pushMock = vi.fn();
const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    refresh: refreshMock,
  }),
}));

vi.mock("@/modules/products/actions", () => ({
  createProductAction: vi.fn(),
  updateProductAction: vi.fn(),
  setProductActiveAction: vi.fn(),
}));

vi.mock("@/modules/inventory/actions", () => ({
  adjustStockAction: vi.fn(),
  createConversionRuleAction: vi.fn(),
  executeStockConversionAction: vi.fn(),
  getInventoryMovementsAction: vi.fn(async () => ({ ok: true, data: [] })),
  setConversionRuleActiveAction: vi.fn(),
}));

vi.mock("@/modules/categories/actions", () => ({
  saveCategoryAction: vi.fn(),
  setCategoryActiveAction: vi.fn(),
}));

const categories = [
  { id: "dessert", name: "ของหวาน", parentId: null, description: null, color: null, active: true },
  { id: "drink", name: "เครื่องดื่ม", parentId: null, description: null, color: "blue", active: false },
];

const SAMPLE_PRODUCTS: ProductDTO[] = [
  {
    id: "prod-1",
    sku: "CAKE-001",
    name: "ข้าวเหนียวมะม่วง",
    categoryId: "dessert",
    category: "ของหวาน",
    priceMinor: 40000,
    stockQty: 12,
    unitName: "กล่อง",
    variantGroup: null,
    lowStockThreshold: 5,
    isBundle: false,
    active: true,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  },
  {
    id: "prod-2",
    sku: "DRINK-002",
    name: "ชาเย็น",
    categoryId: "drink",
    category: "เครื่องดื่ม",
    priceMinor: 6500,
    stockQty: 2,
    unitName: "แก้ว",
    variantGroup: "เย็น",
    lowStockThreshold: 5,
    isBundle: false,
    active: false,
    createdAt: new Date("2026-01-02T00:00:00Z"),
    updatedAt: new Date("2026-01-02T00:00:00Z"),
  },
];

const SAMPLE_LIST: ProductListResult = {
  items: SAMPLE_PRODUCTS,
  page: 1,
  pageSize: 20,
  totalCount: 2,
  totalPages: 1,
  stats: {
    totalProducts: 2,
    activeProducts: 1,
    totalStock: 14,
    categoriesCount: 2,
  },
};

afterEach(() => {
  cleanup();
  pushMock.mockClear();
  refreshMock.mockClear();
});

describe("ProductsClient redesign", () => {
  it("searches while typing and clears the query without changing the filter", () => {
    vi.useFakeTimers();
    try {
      render(<ProductsClient categories={categories} initialData={SAMPLE_LIST}
        initialSearch="" initialActiveFilter="inactive" conversionRules={[]}
        stockConversions={[]} allActiveProducts={SAMPLE_PRODUCTS} />);
      const input = screen.getByPlaceholderText("Search by product name, SKU, or category...");
      fireEvent.change(input, { target: { value: "CAKE" } });
      vi.advanceTimersByTime(300);
      expect(pushMock).toHaveBeenLastCalledWith("/products?search=CAKE&status=inactive");
      fireEvent.change(input, { target: { value: "" } });
      expect(pushMock).toHaveBeenLastCalledWith("/products?status=inactive");
    } finally {
      vi.useRealTimers();
    }
  });

  it("filters categories, shows an empty result, and clears within the current filter", () => {
    render(<ProductsClient categories={categories} initialData={SAMPLE_LIST}
      initialSearch="" initialActiveFilter="all" conversionRules={[]}
      stockConversions={[]} allActiveProducts={SAMPLE_PRODUCTS} />);
    fireEvent.click(screen.getByRole("tab", { name: "หมวดหมู่" }));
    fireEvent.change(screen.getByLabelText("ค้นหาหมวดหมู่"), { target: { value: "เครื่องดื่ม" } });
    expect(screen.getByText("ไม่พบหมวดหมู่ที่ตรงกับคำค้นหา")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "แสดงรายการที่ปิดใช้งาน" }));
    expect(screen.getByRole("cell", { name: "เครื่องดื่ม" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "ล้างคำค้นหา" }));
    expect(screen.getByRole("cell", { name: "ของหวาน" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "เครื่องดื่ม" })).toBeTruthy();
  });

});
