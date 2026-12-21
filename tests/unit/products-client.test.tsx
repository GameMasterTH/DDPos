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
    imageUrl: null,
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
    imageUrl: null,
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
  it("renders header, real tabs, toolbar controls, and product table data", () => {
    render(
      <ProductsClient
        categories={categories}
        initialData={SAMPLE_LIST}
        initialSearch=""
        initialActiveFilter="all"
        conversionRules={[]}
        stockConversions={[]}
        allActiveProducts={SAMPLE_PRODUCTS.filter((p) => p.active)}
      />,
    );

    expect(screen.getByRole("heading", { name: "สินค้า" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "เพิ่มสินค้า" })).toBeTruthy();

    expect(screen.getByRole("tab", { name: "สินค้า" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "แปลงหน่วยสต็อก" }).getAttribute("aria-selected")).toBe("false");

    expect(screen.getByPlaceholderText("ค้นหา")).toBeTruthy();
    expect(screen.getByRole("button", { name: "แสดงรายการที่ปิดใช้งาน" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "รับสินค้าเข้า" }).getAttribute("href")).toBe("/receiving");

    expect(screen.getByRole("cell", { name: "ข้าวเหนียวมะม่วง" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "฿400.00" })).toBeTruthy();
    expect(screen.getAllByText("ใช้งานอยู่").length).toBeGreaterThan(0);
    expect(screen.getAllByText("ปิดใช้งาน").length).toBeGreaterThan(0);
    expect(screen.getAllByText("ใกล้หมด").length).toBeGreaterThan(0);

    // No fake checkboxes since bulk actions are not implemented
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });

  it("switches to Stock Conversions tab with click and arrow keys", () => {
    render(
      <ProductsClient
        categories={categories}
        initialData={SAMPLE_LIST}
        initialSearch=""
        initialActiveFilter="all"
        conversionRules={[]}
        stockConversions={[]}
        allActiveProducts={SAMPLE_PRODUCTS.filter((p) => p.active)}
      />,
    );

    const productsTab = screen.getByRole("tab", { name: "สินค้า" });
    fireEvent.keyDown(productsTab, { key: "ArrowRight" });
    const categoryTab = screen.getByRole("tab", { name: "หมวดหมู่" });
    expect(categoryTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("button", { name: "เพิ่มหมวดหมู่" })).toBeTruthy();
    fireEvent.keyDown(categoryTab, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "แปลงหน่วยสต็อก" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("heading", { name: "สร้างกฎการแปลงหน่วย" })).toBeTruthy();
  });

  it("navigates with search and inactive toggle filters", () => {
    render(
      <ProductsClient
        categories={categories}
        initialData={SAMPLE_LIST}
        initialSearch=""
        initialActiveFilter="all"
        conversionRules={[]}
        stockConversions={[]}
        allActiveProducts={SAMPLE_PRODUCTS.filter((p) => p.active)}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText("ค้นหา"), {
      target: { value: "ชาเย็น" },
    });
    fireEvent.submit(screen.getByPlaceholderText("ค้นหา").closest("form")!);
    expect(pushMock).toHaveBeenCalledWith(
      `/products?search=${encodeURIComponent("ชาเย็น")}`,
    );

    fireEvent.click(screen.getByRole("button", { name: "แสดงรายการที่ปิดใช้งาน" }));
    expect(pushMock).toHaveBeenCalledWith(
      `/products?search=${encodeURIComponent("ชาเย็น")}&status=inactive`,
    );
  });

  it("searches while typing and clears the query without changing the filter", () => {
    vi.useFakeTimers();
    try {
      render(<ProductsClient categories={categories} initialData={SAMPLE_LIST}
        initialSearch="" initialActiveFilter="inactive" conversionRules={[]}
        stockConversions={[]} allActiveProducts={SAMPLE_PRODUCTS} />);
      const input = screen.getByPlaceholderText("ค้นหา");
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

  it("opens and closes Add Product modal on Escape", () => {
    render(
      <ProductsClient
        categories={categories}
        initialData={SAMPLE_LIST}
        initialSearch=""
        initialActiveFilter="all"
        conversionRules={[]}
        stockConversions={[]}
        allActiveProducts={SAMPLE_PRODUCTS.filter((p) => p.active)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "เพิ่มสินค้า" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "เพิ่มสินค้า" })).toBeTruthy();
    const select = screen.getByRole("combobox", { name: /หมวดหมู่/ }) as HTMLSelectElement;
    expect(Array.from(select.options, option => option.value)).toEqual(["", "dessert"]);
    expect(screen.queryByRole("textbox", { name: /^หมวดหมู่$/ })).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens Stock Adjustment modal from row action and renders empty state when filtered empty", () => {
    const emptyData: ProductListResult = {
      ...SAMPLE_LIST,
      items: [],
      totalCount: 0,
    };

    const { rerender } = render(
      <ProductsClient
        categories={categories}
        initialData={SAMPLE_LIST}
        initialSearch=""
        initialActiveFilter="all"
        conversionRules={[]}
        stockConversions={[]}
        allActiveProducts={SAMPLE_PRODUCTS.filter((p) => p.active)}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "ปรับสต็อกและประวัติ ข้าวเหนียวมะม่วง" }),
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "ปรับสต็อกและประวัติ" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });

    rerender(
      <ProductsClient
        categories={categories}
        initialData={emptyData}
        initialSearch="ไม่มีสินค้านี้"
        initialActiveFilter="all"
        conversionRules={[]}
        stockConversions={[]}
        allActiveProducts={[]}
      />,
    );
    expect(screen.getByText("ไม่พบสินค้าที่ตรงกับตัวกรอง")).toBeTruthy();
  });

  it("uses viewport-fit flex layout with independent table scroll container and sticky header", () => {
    const { container } = render(
      <ProductsClient
        categories={categories}
        initialData={SAMPLE_LIST}
        initialSearch=""
        initialActiveFilter="all"
        conversionRules={[]}
        stockConversions={[]}
        allActiveProducts={SAMPLE_PRODUCTS.filter((p) => p.active)}
      />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain("flex-col");
    expect(root.className).toContain("md:h-[calc(100dvh-4rem)]");
    expect(root.className).toContain("md:overflow-hidden");
    expect(root.className).toContain("lg:h-full");
    expect(root.className).toContain("lg:overflow-hidden");

    const scrollRegion = screen.getByRole("region", { name: "ตารางรายการสินค้า" });
    expect(scrollRegion.getAttribute("tabindex")).toBe("0");
    expect(scrollRegion.className).toContain("flex-1");
    expect(scrollRegion.className).toContain("min-h-0");
    expect(scrollRegion.className).toContain("overflow-auto");

    const table = scrollRegion.querySelector("table")!;
    expect(table.className).toContain("border-separate");
    expect(table.className).toContain("border-spacing-0");

    const thead = table.querySelector("thead")!;
    expect(thead.className).toContain("sticky");
    expect(thead.className).toContain("top-0");

    const headers = table.querySelectorAll("thead th");
    expect(headers.length).toBe(8);
    headers.forEach((th) => {
      expect(th.className).toContain("border-b");
      expect(th.className).toContain("bg-[#F5F1ED]");
    });
  });
});
