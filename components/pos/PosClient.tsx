"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CakeSlice,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cookie,
  Coffee,
  CreditCard,
  Croissant,
  Delete,
  Gift,
  LayoutGrid,
  Minus,
  Plus,
  Search,
  ShoppingCart,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { formatThb, minorToBahtInput, parseBahtToMinor } from "@/lib/currency";
import type { ActionResult } from "@/lib/server/errors";
import {
  listActiveProductsForPosAction,
  lookupPosProductBySkuAction,
} from "@/modules/products/actions";
import {
  evaluatePromotionsForCart,
  type PromotionRuleInput,
} from "@/modules/promotions/engine";
import { checkoutSaleAction } from "@/modules/sales/actions";
import type { ReceiptDTO } from "@/modules/sales/service";
import ProductVisual from "./ProductVisual";
import ReceiptModal from "./ReceiptModal";

export type PosProduct = {
  id: string;
  sku: string;
  name: string;
  category: string;
  priceMinor: number;
  stockQty: number;
  onHandQty?: number;
  reservedQty?: number;
  unitName?: string;
  lowStockThreshold?: number;
  imageUrl?: string | null;
  isBundle?: boolean;
  stockParts?: Array<{ productId: string; qty: number; available: number }>;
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
  expectedDiscountMinor?: number;
}) => Promise<ActionResult<ReceiptDTO>>;

interface PosClientProps {
  initialProducts: PosProduct[];
  initialSearch?: string;
  cashierName?: string;
  storeName?: string;
  openShift?: { id: string; openedAt: string; openingCashMinor: number } | null;
  userRole?: "MANAGER" | "CASHIER";
  activePromotions?: PromotionRuleInput[];
  onCheckout?: CheckoutHandler;
  onLookupSku?: (sku: string) => Promise<ActionResult<PosProduct>>;
  onRefreshProducts?: () => Promise<ActionResult<PosProduct[]>>;
}

const LOW_STOCK_THRESHOLD = 5;
const PAGE_SIZE = 8;

function getCategoryIcon(category: string) {
  if (category === "All") return LayoutGrid;
  const key = category.trim().toLowerCase();
  if (
    key.includes("bread") ||
    key.includes("croissant") ||
    key.includes("pastry") ||
    key.includes("ขนมปัง") ||
    key.includes("ครัวซอง")
  ) {
    return Croissant;
  }
  if (
    key.includes("cake") ||
    key.includes("brownie") ||
    key.includes("เค้ก") ||
    key.includes("บราวนี่") ||
    key.includes("มัฟฟิน")
  ) {
    return CakeSlice;
  }
  if (key.includes("cookie") || key.includes("คุกกี้")) {
    return Cookie;
  }
  if (
    key.includes("drink") ||
    key.includes("coffee") ||
    key.includes("tea") ||
    key.includes("เครื่องดื่ม") ||
    key.includes("กาแฟ") ||
    key.includes("ชา")
  ) {
    return Coffee;
  }
  return Tag;
}

function formatUnitLabel(unitName?: string): string {
  if (!unitName || unitName === "pcs") return "ชิ้น";
  return unitName;
}

function physicalParts(product: PosProduct) {
  return product.stockParts ?? [{ productId: product.id, qty: 1, available: product.stockQty }];
}

// Maximum total for this line after accounting for every other cart line.
// A lookup may be newer than the cart. Use the lower observed balance until refresh.
function lineLimit(product: PosProduct, cart: CartItem[]): number {
  const parts = new Map(physicalParts(product).map((part) => [part.productId, { ...part, used: 0 }]));
  for (const other of cart) {
    if (other.id === product.id) continue;
    for (const part of physicalParts(other)) {
      const shared = parts.get(part.productId);
      if (!shared) continue;
      shared.available = Math.min(shared.available, part.available);
      shared.used += other.quantity * part.qty;
    }
  }
  let limit = product.stockQty;
  for (const { available, used, qty } of parts.values()) {
    limit = Math.min(limit, Math.floor((available - used) / qty));
  }
  return Math.max(0, limit);
}

function reconcileCartWithProducts(
  currentCart: CartItem[],
  refreshedProducts: PosProduct[],
): {
  nextCart: CartItem[];
  removedNames: string[];
  clampedNames: string[];
  priceChangedNames: string[];
} {
  const byId = new Map(refreshedProducts.map((product) => [product.id, product]));
  const nextCart: CartItem[] = [];
  const removedNames: string[] = [];
  const clampedNames: string[] = [];
  const priceChangedNames: string[] = [];

  for (const item of currentCart) {
    const fresh = byId.get(item.id);
    const limit = fresh ? lineLimit(fresh, nextCart) : 0;
    if (!fresh || limit <= 0) {
      removedNames.push(item.name);
      continue;
    }

    if (fresh.priceMinor !== item.priceMinor) {
      priceChangedNames.push(fresh.name);
    }

    const nextQty = Math.min(item.quantity, limit);
    if (nextQty < item.quantity) {
      clampedNames.push(`${fresh.name} (${nextQty})`);
    }

    nextCart.push({
      id: fresh.id,
      sku: fresh.sku,
      name: fresh.name,
      category: fresh.category,
      priceMinor: fresh.priceMinor,
      stockQty: fresh.stockQty,
      onHandQty: fresh.onHandQty,
      reservedQty: fresh.reservedQty,
      stockParts: fresh.stockParts,
      unitName: fresh.unitName,
      lowStockThreshold: fresh.lowStockThreshold,
      imageUrl: fresh.imageUrl,
      isBundle: fresh.isBundle,
      quantity: nextQty,
    });
  }

  return { nextCart, removedNames, clampedNames, priceChangedNames };
}

export default function PosClient({
  initialProducts,
  initialSearch = "",
  storeName = "Marvelle POS",
  openShift,
  userRole,
  activePromotions = [],
  onCheckout = checkoutSaleAction,
  onLookupSku = lookupPosProductBySkuAction,
  onRefreshProducts = listActiveProductsForPosAction,
}: PosClientProps) {
  const cashierShiftMissing = userRole === "CASHIER" && openShift === null;
  const router = useRouter();
  const [products, setProducts] = useState<PosProduct[]>(initialProducts);
  const [prevInitialProducts, setPrevInitialProducts] =
    useState<PosProduct[]>(initialProducts);
  if (prevInitialProducts !== initialProducts) {
    setPrevInitialProducts(initialProducts);
    setProducts(initialProducts);
  }
  const [cart, setCart] = useState<CartItem[]>([]);
  const [search, setSearch] = useState(initialSearch);
  const [previousInitialSearch, setPreviousInitialSearch] = useState(initialSearch);
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [currentPage, setCurrentPage] = useState(1);
  if (previousInitialSearch !== initialSearch) {
    setPreviousInitialSearch(initialSearch);
    setSearch(initialSearch);
    setSelectedCategory("All");
    setCurrentPage(1);
  }
  const [cashInput, setCashInput] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const [receipt, setReceipt] = useState<ReceiptDTO | null>(null);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
  const [isCheckoutModalOpen, setIsCheckoutModalOpen] = useState(false);
  const [isCartDrawerOpen, setIsCartDrawerOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const cartRef = useRef<CartItem[]>(cart);
  const cartTriggerRef = useRef<HTMLButtonElement | null>(null);
  const closeCartDrawerButtonRef = useRef<HTMLButtonElement | null>(null);
  const prevCartDrawerOpenRef = useRef(false);

  // Stable idempotency key per cart+cash attempt; reset only when payload changes or checkout succeeds
  const pendingRequestIdRef = useRef<string | null>(null);

  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  useEffect(() => {
    if (isCartDrawerOpen) {
      closeCartDrawerButtonRef.current?.focus();
    } else if (prevCartDrawerOpenRef.current) {
      cartTriggerRef.current?.focus();
    }
    prevCartDrawerOpenRef.current = isCartDrawerOpen;
  }, [isCartDrawerOpen]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (isClearConfirmOpen) {
          event.preventDefault();
          setIsClearConfirmOpen(false);
          return;
        }
        if (isCheckoutModalOpen) {
          if (!isPending) {
            event.preventDefault();
            setIsCheckoutModalOpen(false);
          }
          return;
        }
        if (isCartDrawerOpen) {
          event.preventDefault();
          setIsCartDrawerOpen(false);
          return;
        }
        if (
          document.activeElement === searchInputRef.current &&
          search.length > 0
        ) {
          event.preventDefault();
          setSearch("");
          setCurrentPage(1);
        }
        return;
      }

      const target = event.target as HTMLElement | null;
      const tagName = target?.tagName;
      if (
        tagName === "INPUT" ||
        tagName === "TEXTAREA" ||
        tagName === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }

      if (event.key === "/" || event.key === "F2") {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isCartDrawerOpen, isCheckoutModalOpen, isClearConfirmOpen, isPending, search]);

  const resetPendingRequestId = () => {
    pendingRequestIdRef.current = null;
  };

  const categories = useMemo(() => {
    const unique = Array.from(new Set(products.map((p) => p.category))).sort(
      (a, b) => a.localeCompare(b),
    );
    return ["All", ...unique];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLowerCase();
    return products.filter((product) => {
      const matchesCategory =
        selectedCategory === "All" || product.category === selectedCategory;
      if (!matchesCategory) return false;
      if (!query) return true;
      return (
        product.name.toLowerCase().includes(query) ||
        product.sku.toLowerCase().includes(query) ||
        product.category.toLowerCase().includes(query)
      );
    });
  }, [products, search, selectedCategory]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pageStartIndex = (safePage - 1) * PAGE_SIZE;
  const paginatedProducts = useMemo(
    () => filteredProducts.slice(pageStartIndex, pageStartIndex + PAGE_SIZE),
    [filteredProducts, pageStartIndex],
  );

  const addToCart = (product: PosProduct, scanned = false) => {
    if (product.stockQty <= 0 || isPending) {
      return;
    }

    const existing = cartRef.current.find((item) => item.id === product.id);
    const limit = lineLimit(product, cartRef.current);
    if ((existing?.quantity ?? 0) >= limit) {
      const detail = product.reservedQty || limit < product.stockQty
        ? "จำนวนพร้อมขายสำหรับรายการนี้"
        : "คงเหลือในสต็อก";
      setErrorMessage(
        `ไม่สามารถเพิ่ม "${product.name}" ได้: ${detail} ${limit} ${formatUnitLabel(product.unitName)}`,
      );
      return;
    }

    setErrorMessage(null);
    resetPendingRequestId();

    const nextQty = (existing?.quantity ?? 0) + 1;
    setLiveAnnouncement(scanned ? `เพิ่ม ${product.name} จากรหัสสินค้า SKU` : `เพิ่ม ${product.name} ลงตะกร้า จำนวน ${nextQty}`);

    setCart((prev) => {
      const found = prev.find((item) => item.id === product.id);
      if ((found?.quantity ?? 0) >= lineLimit(product, prev)) return prev;
      if (found) {
        return prev.map((item) =>
          item.id === product.id
            ? { ...product, quantity: item.quantity + 1 }
            : item,
        );
      }
      return [...prev, { ...product, quantity: 1 }];
    });
  };

  const handleSearchKeyDown = async (
    event: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key !== "Enter") return;

    const sku = search.trim();
    if (!sku || isPending || isLookingUp) return;

    event.preventDefault();
    setIsLookingUp(true);

    try {
      const res = await onLookupSku(sku);
      if (!res.ok) {
        setErrorMessage(res.message);
        return;
      }

      const product = res.data;
      setProducts((prev) => {
        const exists = prev.some((item) => item.id === product.id);
        return exists
          ? prev.map((item) => (item.id === product.id ? product : item))
          : [...prev, product];
      });

      if (product.stockQty <= 0) {
        setErrorMessage(`ไม่สามารถเพิ่ม "${product.name}" ได้: สินค้าหมด`);
      } else {
        addToCart(product, true);
      }
      setSearch("");
    } catch {
      setErrorMessage("ไม่สามารถค้นหารหัสสินค้าได้ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setIsLookingUp(false);
    }
  };

  const increaseQty = (id: string) => {
    if (isPending) return;
    setErrorMessage(null);
    resetPendingRequestId();
    setCart((prev) =>
      prev.map((item) =>
        item.id === id && item.quantity < lineLimit(item, prev)
          ? { ...item, quantity: item.quantity + 1 }
          : item,
      ),
    );
  };

  const decreaseQty = (id: string) => {
    if (isPending) return;
    setErrorMessage(null);
    resetPendingRequestId();
    setCart((prev) =>
      prev
        .map((item) =>
          item.id === id ? { ...item, quantity: item.quantity - 1 } : item,
        )
        .filter((item) => item.quantity > 0),
    );
  };

  const removeItem = (id: string) => {
    if (isPending) return;
    const removed = cartRef.current.find((item) => item.id === id);
    if (removed) {
      setLiveAnnouncement(`ลบ ${removed.name} ออกจากตะกร้าแล้ว`);
    }
    setErrorMessage(null);
    resetPendingRequestId();
    setCart((prev) => prev.filter((item) => item.id !== id));
  };

  const confirmClearCart = () => {
    if (isPending) return;
    setErrorMessage(null);
    resetPendingRequestId();
    setCart([]);
    setCashInput("");
    setIsClearConfirmOpen(false);
    setLiveAnnouncement("ล้างตะกร้าสินค้าเรียบร้อยแล้ว");
  };

  const pricing = useMemo(
    () =>
      evaluatePromotionsForCart(
        cart.map((item) => ({
          productId: item.id,
          unitPriceMinor: item.priceMinor,
          qty: item.quantity,
        })),
        activePromotions,
      ),
    [cart, activePromotions],
  );

  const totalMinor = pricing.netTotalMinor;
  const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);
  const subtotalMinor = pricing.grossTotalMinor;

  const parsedCashMinor = cashInput.trim() ? parseBahtToMinor(cashInput) : null;
  const changePreviewMinor =
    parsedCashMinor !== null && totalMinor > 0
      ? parsedCashMinor - totalMinor
      : null;

  const handleKeypadPress = (key: string) => {
    if (isPending) return;
    setErrorMessage(null);
    resetPendingRequestId();
    setCashInput((prev) => {
      if (key === "BACKSPACE") {
        return prev.slice(0, -1);
      }
      if (key === ".") {
        if (prev.includes(".")) return prev;
        return prev === "" ? "0." : `${prev}.`;
      }
      // Prevent more than 2 decimal places
      const dotIndex = prev.indexOf(".");
      if (dotIndex !== -1 && prev.length - dotIndex > 2) {
        return prev;
      }
      if (prev === "0" && key === "0") {
        return prev;
      }
      if (prev === "0" && key !== ".") {
        return key;
      }
      return `${prev}${key}`;
    });
  };

  const handleCheckout = () => {
    if (isPending || cashierShiftMissing) return;
    setErrorMessage(null);

    if (cart.length === 0) {
      setErrorMessage("ตะกร้าสินค้าว่าง กรุณาเลือกสินค้าอย่างน้อย 1 รายการ");
      return;
    }

    if (parsedCashMinor === null) {
      setErrorMessage("กรุณากรอกจำนวนเงินสดที่รับมาให้ถูกต้อง (บาท)");
      return;
    }

    if (parsedCashMinor < totalMinor) {
      setErrorMessage(
        `เงินสดที่รับมา (${formatThb(parsedCashMinor)}) น้อยกว่ายอดสุทธิ (${formatThb(totalMinor)})`,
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
      ...(pricing.discountTotalMinor > 0
        ? { expectedDiscountMinor: pricing.discountTotalMinor }
        : {}),
    };

    startTransition(async () => {
      try {
        const result = await onCheckout(payload);

        if (!result.ok) {
          if (result.code === "PRICE_CHANGED" || result.code === "OUT_OF_STOCK") {
            resetPendingRequestId();
            try {
              const refreshed = await onRefreshProducts();
              router.refresh();
              if (refreshed?.ok) {
                setProducts(refreshed.data);
                const {
                  nextCart,
                  removedNames,
                  clampedNames,
                  priceChangedNames,
                } = reconcileCartWithProducts(cartRef.current, refreshed.data);
                setCart(nextCart);

                const details: string[] = [];
                if (priceChangedNames.length > 0) {
                  details.push(`อัปเดตราคา: ${priceChangedNames.join(", ")}`);
                }
                if (clampedNames.length > 0) {
                  details.push(`ปรับจำนวน: ${clampedNames.join(", ")}`);
                }
                if (removedNames.length > 0) {
                  details.push(
                    `นำออก (สินค้าหมด/ปิดการขาย): ${removedNames.join(", ")}`,
                  );
                }

                setErrorMessage(
                  `ราคาหรือสต็อกสินค้ามีการเปลี่ยนแปลง และได้รีเฟรชข้อมูลล่าสุดแล้ว${details.length > 0 ? ` (${details.join(" · ")})` : ""} กรุณาตรวจสอบยอดสุทธิก่อนกดชำระเงินอีกครั้ง`,
                );
                return;
              }
            } catch {
              router.refresh();
            }
          }

          setErrorMessage(result.message);
          return;
        }

        // Clear cart ONLY after server commit succeeds
        resetPendingRequestId();
        setReceipt(result.data);
        setCart([]);
        setCashInput("");
        setIsCheckoutModalOpen(false);
        setIsCartDrawerOpen(false);
        setLiveAnnouncement("ชำระเงินสำเร็จ");
        router.refresh();
      } catch {
        setErrorMessage(
          "เกิดข้อผิดพลาดระหว่างเชื่อมต่อเซิร์ฟเวอร์ กรุณากดชำระเงินอีกครั้งเพื่อลองใหม่โดยไม่คิดเงินซ้ำ",
        );
      }
    });
  };

  const firstActivePromo = activePromotions.find((p) => p.active);

  return (
    <div className="relative flex h-full flex-col lg:min-h-[36rem]">
      <h1 className="sr-only">{storeName} หน้าขาย (POS)</h1>

      {/* Screen-reader live region for cart updates */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* Main 2-column POS Workspace */}
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_clamp(340px,28vw,440px)]">
        {/* Left/Center Catalog Workspace */}
        <section
          aria-label="รายการสินค้า"
          className="@container flex min-h-0 min-w-0 flex-col overflow-y-auto px-4 py-3 sm:px-6 lg:overflow-y-hidden">
          {/* Shift Status Banner (shown only when relevant) */}
          {(openShift || userRole === "CASHIER") && (
            <div className="mb-2.5 shrink-0">
              {openShift ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#28632D]/20 bg-[#E1EDDE] px-3.5 py-2 text-xs sm:text-sm text-[#28632D]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center rounded-full bg-[#28632D] px-2 py-0.5 text-[11px] font-semibold text-white">
                      เปิดกะแล้ว
                    </span>
                    <span className="tabular-nums">
                      เงินสดเปิดกะ:{" "}
                      <strong className="font-semibold">
                        {formatThb(openShift.openingCashMinor)}
                      </strong>
                    </span>
                  </div>
                  <Link
                    href="/shifts"
                    className="font-semibold text-[#28632D] underline underline-offset-2 hover:text-[#1D4821]">
                    จัดการกะ
                  </Link>
                </div>
              ) : cashierShiftMissing ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#99500F]/30 bg-[#FFF1DF] px-4 py-2.5 text-sm text-[#99500F]">
                  <div className="flex items-center gap-2 font-medium">
                    <AlertTriangle size={18} aria-hidden="true" className="shrink-0" />
                    <span>ยังไม่ได้เปิดกะ กรุณาเปิดกะก่อนชำระเงิน</span>
                  </div>
                  <Link
                    href="/shifts"
                    className="inline-flex min-h-[38px] items-center rounded-[10px] bg-[#99500F] px-3.5 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-[#7B3F0B]">
                    เปิดกะ
                  </Link>
                </div>
              ) : null}
            </div>
          )}

          {/* Full-width Search Bar (matching reference layout) */}
          <div className="relative mb-2.5 w-full shrink-0">
            <Search
              size={18}
              strokeWidth={2}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[#71665F]"
            />
            <input
              ref={searchInputRef}
              type="text"
              aria-label="ค้นหาสินค้า"
              placeholder="ค้นหาสินค้า..."
              value={search}
              disabled={isLookingUp}
              onChange={(e) => {
                setSearch(e.target.value);
                setCurrentPage(1);
              }}
              onKeyDown={handleSearchKeyDown}
              className="min-h-[44px] w-full rounded-[12px] border border-[#E5DFD9] bg-white py-2 pr-12 pl-10 text-sm text-[#30241F] shadow-[0_1px_3px_rgb(48_36_31/4%)] placeholder:text-[#71665F] transition-colors focus:border-[#793E25] focus:outline-none focus:ring-2 focus:ring-[#793E25]/25 disabled:opacity-60"
            />
            {search.length > 0 && !isLookingUp ? (
              <button
                type="button"
                aria-label="ล้างคำค้นหา"
                onClick={() => {
                  setSearch("");
                  setCurrentPage(1);
                  searchInputRef.current?.focus();
                }}
                className="absolute top-1/2 right-2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-[#71665F] hover:bg-[#F0E0D4] hover:text-[#30241F]">
                <X size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            ) : !isLookingUp ? (
              <kbd
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded-md border border-[#E5DFD9] bg-[#F8F6F3] px-2 py-0.5 font-mono text-xs font-medium text-[#71665F] sm:inline-block">
                /
              </kbd>
            ) : null}
            {isLookingUp && (
              <p className="mt-1 pl-1 text-xs text-[#793E25]">
                กำลังค้นหารหัสสินค้า...
              </p>
            )}
          </div>

          {/* Category Filter Pills Row (directly under search bar) */}
          <div
            role="group"
            aria-label="กรองสินค้าตามหมวดหมู่"
            className="scrollbar-subtle mb-3 flex min-w-0 shrink-0 items-center gap-2 overflow-x-auto pb-1">
            {categories.map((category) => {
              const isSelected = selectedCategory === category;
              const Icon = getCategoryIcon(category);
              const label = category === "All" ? "ทั้งหมด" : category;

              return (
                <button
                  key={category}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedCategory(category);
                    setCurrentPage(1);
                  }}
                  className={`inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[10px] border px-3.5 py-1 text-sm font-medium whitespace-nowrap transition-colors duration-150 ${
                    isSelected
                      ? "border-[#793E25] bg-[#793E25] text-white shadow-sm"
                      : "border-[#E5DFD9] bg-white text-[#30241F] hover:border-[#CBB9AC] hover:bg-[#F0E0D4]/50"
                  }`}>
                  <Icon size={16} strokeWidth={2} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/* Product Grid */}
          {products.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-[16px] border border-[#E5DFD9] bg-white px-6 py-14 text-center shadow-[0_2px_8px_rgb(48_36_31/5%)]">
              <CakeSlice
                size={40}
                strokeWidth={1.6}
                aria-hidden="true"
                className="mb-3 text-[#71665F]/60"
              />
              <p className="text-base font-medium text-[#30241F]">
                ยังไม่มีสินค้าที่เปิดขาย
              </p>
              <p className="mt-1 text-sm text-[#71665F]">
                กรุณาเพิ่มสินค้าหรือเปิดใช้งานสินค้าในเมนูสินค้า
              </p>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-[16px] border border-[#E5DFD9] bg-white px-6 py-14 text-center shadow-[0_2px_8px_rgb(48_36_31/5%)]">
              <Search
                size={36}
                strokeWidth={1.6}
                aria-hidden="true"
                className="text-[#71665F]/60"
              />
              <p className="text-base font-medium text-[#30241F]">
                ไม่พบสินค้าที่ตรงกับคำค้นหาหรือหมวดหมู่ที่เลือก
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setSelectedCategory("All");
                  setCurrentPage(1);
                }}
                className="min-h-[42px] cursor-pointer rounded-full border border-[#E5DFD9] bg-[#F8F6F3] px-5 py-2 text-sm font-medium text-[#30241F] transition-colors hover:border-[#793E25] hover:bg-[#F0E0D4]">
                ล้างตัวกรอง
              </button>
            </div>
          ) : (
            <div className="flex flex-col lg:min-h-0 lg:flex-1">
              <div className="lg:min-h-0 lg:flex-1">
                <div className="pos-product-grid">
                  {paginatedProducts.map((product) => {
                    const outOfStock = product.stockQty <= 0;
                    const threshold =
                      product.lowStockThreshold ?? LOW_STOCK_THRESHOLD;
                    const lowStock =
                      product.stockQty > 0 && product.stockQty <= threshold;
                    const unitLabel = formatUnitLabel(product.unitName);

                    return (
                      <button
                        key={product.id}
                        type="button"
                        disabled={outOfStock || isPending}
                        onClick={() => addToCart(product)}
                        className={`group flex min-h-0 flex-col rounded-[16px] border border-[#E5DFD9] bg-white p-2 text-left shadow-[0_2px_8px_rgb(48_36_31/5%)] transition-all duration-150 ${
                          outOfStock || isPending
                            ? "cursor-not-allowed bg-[#F8F6F3] opacity-60"
                            : "cursor-pointer hover:-translate-y-0.5 hover:border-[#CBB9AC] hover:shadow-[0_6px_16px_rgb(48_36_31/9%)] active:translate-y-0"
                        }`}>
                        <ProductVisual
                          category={product.category}
                          name={product.name}
                          isBundle={product.isBundle}
                          imageUrl={product.imageUrl}
                          size="card"
                        />

                        <div className="mt-1.5 flex shrink-0 flex-col px-0.5">
                          <span
                            role="heading"
                            aria-level={3}
                            className="line-clamp-1 text-[15px] font-bold leading-snug text-[#30241F] xl:text-[16px]">
                            {product.name}
                          </span>

                          <div className="mt-0.5 flex items-baseline justify-between gap-1">
                            <span className="text-[17px] font-bold leading-tight text-[#793E25] tabular-nums xl:text-[18px]">
                              {formatThb(product.priceMinor)}
                            </span>
                            {product.isBundle && (
                              <span className="shrink-0 rounded-full bg-[#F0E0D4] px-2 py-0.5 text-[11px] font-semibold text-[#793E25]">
                                ชุดเซ็ต
                              </span>
                            )}
                          </div>

                          <div className="mt-1.5 flex items-center justify-between gap-2">
                            <span
                              title="จำนวนพร้อมขายหลังหักยอดจอง"
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold leading-snug tabular-nums ${
                                outOfStock
                                  ? "bg-[#FBE8E8] text-[#A32F35]"
                                  : lowStock
                                    ? "bg-[#FFF1DF] text-[#99500F]"
                                    : "bg-[#E1EDDE] text-[#28632D]"
                              }`}>
                              {outOfStock
                                ? product.reservedQty ? "จองครบแล้ว" : "สินค้าหมด"
                                : lowStock
                                  ? `ใกล้หมด ${product.stockQty} ${unitLabel}`
                                  : `พร้อมขาย ${product.stockQty} ${unitLabel}`}
                            </span>

                            <span
                              aria-hidden="true"
                              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] text-white transition-colors duration-150 ${
                                outOfStock || isPending
                                  ? "bg-[#71665F]/40"
                                  : "bg-[#793E25] group-hover:bg-[#65321E]"
                          }`}>
                          <Plus size={18} strokeWidth={2.5} />
                        </span>
                      </div>
                      {!!product.reservedQty && (
                        <p className="mt-1 text-xs text-[#71665F] tabular-nums">
                          คงเหลือจริง {product.onHandQty} · จอง {product.reservedQty}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
                </div>
              </div>

              {totalPages > 1 && (
                <nav
                  aria-label="เปลี่ยนหน้าสินค้า"
                  className="mt-2.5 flex shrink-0 items-center justify-between gap-3 rounded-[12px] border border-[#E5DFD9] bg-white px-3 py-1.5 shadow-[0_1px_3px_rgb(48_36_31/4%)]">
                  <span className="text-xs text-[#71665F] tabular-nums">
                    แสดง {pageStartIndex + 1}–
                    {Math.min(pageStartIndex + PAGE_SIZE, filteredProducts.length)}{" "}
                    จาก {filteredProducts.length} รายการ
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="หน้าก่อนหน้า"
                      disabled={safePage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] border border-[#E5DFD9] bg-white text-[#30241F] transition-colors hover:border-[#CBB9AC] hover:bg-[#F0E0D4]/60 disabled:cursor-not-allowed disabled:opacity-40">
                      <ChevronLeft size={16} strokeWidth={2} aria-hidden="true" />
                    </button>

                    {totalPages <= 7 ? (
                      Array.from({ length: totalPages }, (_, index) => {
                        const page = index + 1;
                        const isActive = page === safePage;
                        return (
                          <button
                            key={page}
                            type="button"
                            aria-label={`หน้า ${page}`}
                            aria-current={isActive ? "page" : undefined}
                            onClick={() => setCurrentPage(page)}
                            className={`inline-flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-[8px] border px-2 text-xs font-semibold tabular-nums transition-colors ${
                              isActive
                                ? "border-[#793E25] bg-[#793E25] text-white"
                                : "border-[#E5DFD9] bg-white text-[#30241F] hover:border-[#CBB9AC] hover:bg-[#F0E0D4]/60"
                            }`}>
                            {page}
                          </button>
                        );
                      })
                    ) : (
                      <span className="px-2 text-xs font-semibold text-[#30241F] tabular-nums">
                        หน้า {safePage} / {totalPages}
                      </span>
                    )}

                    <button
                      type="button"
                      aria-label="หน้าถัดไป"
                      disabled={safePage >= totalPages}
                      onClick={() =>
                        setCurrentPage((p) => Math.min(totalPages, p + 1))
                      }
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] border border-[#E5DFD9] bg-white text-[#30241F] transition-colors hover:border-[#CBB9AC] hover:bg-[#F0E0D4]/60 disabled:cursor-not-allowed disabled:opacity-40">
                      <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
                    </button>
                  </div>
                </nav>
              )}
            </div>
          )}
        </section>

        {/* Mobile/Tablet Cart Drawer Backdrop */}
        {isCartDrawerOpen && (
          <button
            type="button"
            aria-label="ปิดตะกร้าสินค้า"
            onClick={() => setIsCartDrawerOpen(false)}
            className="fixed inset-0 z-40 bg-[#30241F]/50 backdrop-blur-[1px] lg:hidden"
          />
        )}

        {/* Right Cart Panel (Single DOM instance: Drawer on < lg, Persistent column on >= lg) */}
        <aside
          aria-label="ตะกร้าสินค้า"
          role={isCartDrawerOpen ? "dialog" : undefined}
          aria-modal={isCartDrawerOpen ? true : undefined}
          className={`${
            isCartDrawerOpen
              ? "fixed inset-y-0 right-0 z-50 flex w-[min(420px,100vw)] bg-[#F8F6F3] p-0"
              : "hidden lg:flex lg:bg-transparent lg:p-4 lg:pl-0"
          } min-h-0 flex-col`}>
          <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-white shadow-[0_2px_12px_rgb(48_36_31/8%)] lg:rounded-[16px] lg:border lg:border-[#E5DFD9]">
            {/* Cart Header */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E5DFD9] px-5 py-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <ShoppingCart
                  size={22}
                  strokeWidth={2}
                  aria-hidden="true"
                  className="shrink-0 text-[#30241F]"
                />
                <h2 className="truncate text-xl font-bold text-[#30241F] tabular-nums">
                  ตะกร้าสินค้า ({totalItems})
                </h2>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={isPending || cart.length === 0}
                  onClick={() => setIsClearConfirmOpen(true)}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-[10px] px-2.5 py-1.5 text-sm font-medium text-[#A32F35] transition-colors hover:bg-[#FBE8E8] disabled:cursor-not-allowed disabled:opacity-40">
                  <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
                  <span>ล้างตะกร้า</span>
                </button>

                {isCartDrawerOpen && (
                  <button
                    ref={closeCartDrawerButtonRef}
                    type="button"
                    aria-label="ปิดตะกร้าสินค้า"
                    onClick={() => setIsCartDrawerOpen(false)}
                    className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-[10px] text-[#30241F] hover:bg-[#F0E0D4] lg:hidden">
                    <X size={20} strokeWidth={2} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Cart Items List */}
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4">
              {cart.length === 0 ? (
                  <div className="flex min-h-[200px] flex-1 flex-col items-center justify-center py-8 text-center">
                    <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-[#F8F6F3] text-[#71665F]">
                      <ShoppingCart size={28} strokeWidth={1.6} aria-hidden="true" />
                    </div>
                    <p className="text-base font-medium text-[#30241F]">
                      ยังไม่มีสินค้าในตะกร้า
                    </p>
                    <p className="mt-1 text-sm text-[#71665F]">
                      แตะที่สินค้าด้านซ้ายหรือสแกน SKU เพื่อเริ่มรายการขาย
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-[#E5DFD9]">
                    {cart.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                        <ProductVisual
                          category={item.category}
                          name={item.name}
                          isBundle={item.isBundle}
                          imageUrl={item.imageUrl}
                          size="thumb"
                        />

                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="line-clamp-1 text-sm font-semibold text-[#30241F]">
                              {item.name}
                            </p>
                            <button
                              type="button"
                              aria-label={`ลบ ${item.name} ออกจากตะกร้า`}
                              disabled={isPending}
                              onClick={() => removeItem(item.id)}
                              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-[#71665F] transition-colors hover:bg-[#FBE8E8] hover:text-[#A32F35] disabled:opacity-40">
                              <X size={14} strokeWidth={2} aria-hidden="true" />
                            </button>
                          </div>

                          <div className="mt-1.5 flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-[#71665F] tabular-nums">
                              {formatThb(item.priceMinor)}
                            </span>

                            <div className="inline-flex items-center rounded-full border border-[#E5DFD9] bg-[#F8F6F3] p-0.5">
                              <button
                                type="button"
                                aria-label={`ลดจำนวน ${item.name}`}
                                disabled={isPending}
                                onClick={() => decreaseQty(item.id)}
                                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[#30241F] transition-colors hover:bg-[#E5DFD9]/70 disabled:cursor-not-allowed disabled:opacity-40">
                                <Minus size={14} strokeWidth={2.5} aria-hidden="true" />
                              </button>

                              <span className="min-w-[26px] text-center text-sm font-bold text-[#30241F] tabular-nums">
                                {item.quantity}
                              </span>

                              <button
                                type="button"
                                aria-label={`เพิ่มจำนวน ${item.name}`}
                                disabled={isPending || item.quantity >= lineLimit(item, cart)}
                                onClick={() => increaseQty(item.id)}
                                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[#30241F] transition-colors hover:bg-[#E5DFD9]/70 disabled:cursor-not-allowed disabled:opacity-40">
                                <Plus size={14} strokeWidth={2.5} aria-hidden="true" />
                              </button>
                            </div>

                            <span className="min-w-[72px] text-right text-sm font-bold text-[#30241F] tabular-nums">
                              {formatThb(item.priceMinor * item.quantity)}
                            </span>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
              )}
            </div>

            {/* Bottom-aligned Cart Summary & Checkout Button */}
            <div className="shrink-0 space-y-3 border-t border-[#E5DFD9] bg-white px-5 py-4">
                {/* Promotion Notice (authoritative from engine evaluation) */}
                {pricing.appliedDiscounts.length > 0 ? (
                  <div className="flex items-start justify-between gap-2 rounded-[12px] border border-[#99500F]/20 bg-[#FFF1DF] px-3.5 py-2.5 text-sm text-[#30241F]">
                    <div className="flex min-w-0 items-start gap-2">
                      <Gift
                        size={18}
                        strokeWidth={2}
                        aria-hidden="true"
                        className="mt-0.5 shrink-0 text-[#99500F]"
                      />
                      <div className="min-w-0">
                        <p className="font-semibold text-[#99500F]">
                          โปรโมชั่นที่ใช้งานอยู่
                        </p>
                        <ul className="mt-0.5 space-y-0.5 text-xs text-[#30241F]">
                          {pricing.appliedDiscounts.map((discount) => (
                            <li
                              key={`${discount.promotionId}-${discount.productId}`}
                              className="truncate">
                              {discount.promotionNameSnapshot}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                    <CheckCircle2
                      size={18}
                      strokeWidth={2.2}
                      aria-label="ใช้งานแล้ว"
                      className="mt-0.5 shrink-0 text-[#28632D]"
                    />
                  </div>
                ) : firstActivePromo ? (
                  <div className="flex items-center justify-between gap-2 rounded-[12px] border border-[#E5DFD9] bg-[#FFF1DF]/60 px-3.5 py-2.5 text-xs text-[#71665F]">
                    <div className="flex min-w-0 items-center gap-2">
                      <Gift
                        size={16}
                        strokeWidth={2}
                        aria-hidden="true"
                        className="shrink-0 text-[#99500F]"
                      />
                      <span className="truncate font-medium text-[#30241F]">
                        {firstActivePromo.name}
                      </span>
                    </div>
                    <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-[#71665F]">
                      ยังไม่เข้าเงื่อนไข
                    </span>
                  </div>
                ) : null}

                {/* Cart Summary */}
                <div className="space-y-1.5 text-sm">
                  <div className="flex items-center justify-between text-[#30241F]">
                    <span>
                      ยอดรวม ({cart.length} รายการ · {totalItems} ชิ้น)
                    </span>
                    <span className="font-semibold tabular-nums">
                      {formatThb(subtotalMinor)}
                    </span>
                  </div>

                  {pricing.discountTotalMinor > 0 && (
                    <div className="flex items-center justify-between font-medium text-[#28632D]">
                      <span>ส่วนลดโปรโมชั่น</span>
                      <span className="font-semibold tabular-nums">
                        -{formatThb(pricing.discountTotalMinor)}
                      </span>
                    </div>
                  )}

                  <div className="mt-2 flex items-baseline justify-between border-t border-[#E5DFD9] pt-3">
                    <span className="text-lg font-bold text-[#30241F]">
                      ยอดสุทธิ
                    </span>
                    <span className="text-[28px] font-bold leading-tight text-[#793E25] tabular-nums">
                      {formatThb(totalMinor)}
                    </span>
                  </div>
                </div>

                {errorMessage && !isCheckoutModalOpen && (
                  <div
                    role="alert"
                    className="rounded-[12px] border border-[#A32F35]/25 bg-[#FBE8E8] px-3.5 py-2.5 text-sm font-medium text-[#A32F35]">
                    {errorMessage}
                  </div>
                )}

                {/* Checkout Primary Action (Opens Checkout Modal) */}
                <button
                  type="button"
                  disabled={isPending || cart.length === 0 || cashierShiftMissing}
                  onClick={() => {
                    setErrorMessage(null);
                    setIsCheckoutModalOpen(true);
                  }}
                  className="flex min-h-[56px] w-full cursor-pointer items-center justify-center gap-2 rounded-[12px] bg-[#793E25] px-4 py-3 text-lg font-semibold text-white shadow-sm transition-colors duration-150 hover:bg-[#65321E] disabled:cursor-not-allowed disabled:opacity-50">
                  <CreditCard size={20} strokeWidth={2} aria-hidden="true" />
                  <span>ชำระเงิน (Checkout)</span>
                </button>
              </div>
          </div>
        </aside>
      </div>

      {/* Mobile cart summary above the application navigation */}
      {!isCartDrawerOpen && (
        <div className="shrink-0 border-t border-border-warm bg-surface px-4 py-2.5 shadow-[0_-4px_16px_rgb(48_36_31/8%)] max-sm:pb-[max(0.625rem,var(--bottom-nav-curve-height,0px))] lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#71665F] tabular-nums">
                ตะกร้าสินค้า ({totalItems} ชิ้น)
              </p>
              <p className="text-xl font-bold text-[#793E25] tabular-nums">
                {formatThb(totalMinor)}
              </p>
            </div>
            <button
              ref={cartTriggerRef}
              type="button"
              onClick={() => setIsCartDrawerOpen(true)}
              className="inline-flex min-h-[48px] shrink-0 cursor-pointer items-center gap-2 rounded-[12px] bg-[#793E25] px-3 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#65321E] sm:px-5">
              <ShoppingCart size={18} strokeWidth={2} aria-hidden="true" />
              <span>ดูตะกร้า / ชำระเงิน</span>
            </button>
          </div>
        </div>
      )}

      {/* Checkout Modal (Cash Payment Only) */}
      {isCheckoutModalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-[#30241F]/50 p-4 backdrop-blur-[1px]"
          onClick={() => {
            if (!isPending) {
              setIsCheckoutModalOpen(false);
              setErrorMessage(null);
            }
          }}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="checkout-modal-title"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-[820px] flex-col overflow-hidden rounded-[20px] border border-[#E5DFD9] bg-white shadow-2xl">
            {/* Modal Header */}
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#E5DFD9] px-5 py-4">
              <div>
                <h2
                  id="checkout-modal-title"
                  className="text-xl font-bold text-[#30241F]">
                  ชำระเงิน
                </h2>
                <p className="mt-0.5 text-xs font-medium text-[#71665F]">
                  ชำระด้วยเงินสด (THB)
                </p>
              </div>
              <button
                type="button"
                aria-label="ปิดหน้าต่างชำระเงิน"
                disabled={isPending}
                onClick={() => {
                  setIsCheckoutModalOpen(false);
                  setErrorMessage(null);
                }}
                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-[#F8F6F3] text-[#71665F] transition-colors hover:bg-[#F0E0D4] hover:text-[#30241F] disabled:opacity-40">
                <X size={18} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            {/* Modal Body: 2-column layout (Left: Ordered Products, Right: Cash Payment & Keypad) */}
            <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_360px] md:overflow-hidden">
              {/* Left Column: Ordered Products List + Order Summary */}
              <div className="flex min-h-0 flex-col border-b border-[#E5DFD9] bg-[#F8F6F3]/60 md:border-r md:border-b-0">
                <div className="shrink-0 border-b border-[#E5DFD9] px-5 py-3">
                  <h3 className="text-sm font-bold text-[#30241F] tabular-nums">
                    รายการสินค้าที่สั่ง ({cart.length} รายการ · {totalItems} ชิ้น)
                  </h3>
                </div>

                <ul className="max-h-[220px] min-h-0 flex-1 divide-y divide-[#E5DFD9] overflow-y-auto px-5 py-3 md:max-h-none">
                  {cart.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                      <ProductVisual
                        category={item.category}
                        name={item.name}
                        isBundle={item.isBundle}
                        imageUrl={item.imageUrl}
                        size="thumb"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-1 text-sm font-semibold text-[#30241F]">
                          {item.name}
                        </p>
                        <p className="mt-0.5 text-xs text-[#71665F] tabular-nums">
                          {formatThb(item.priceMinor)} × {item.quantity}
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-bold text-[#30241F] tabular-nums">
                        {formatThb(item.priceMinor * item.quantity)}
                      </span>
                    </li>
                  ))}
                </ul>

                {/* Order Summary (Bottom-aligned in left column) */}
                <div className="shrink-0 space-y-1.5 border-t border-[#E5DFD9] bg-white px-5 py-4 text-sm">
                  <div className="flex items-center justify-between text-[#71665F]">
                    <span>
                      ยอดรวม ({cart.length} รายการ · {totalItems} ชิ้น)
                    </span>
                    <span className="font-semibold text-[#30241F] tabular-nums">
                      {formatThb(subtotalMinor)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between border-t border-[#E5DFD9] pt-2.5">
                    <span className="text-base font-bold text-[#30241F]">
                      ยอดสุทธิที่ต้องชำระ
                    </span>
                    <span className="text-2xl font-bold text-[#793E25] tabular-nums">
                      {formatThb(totalMinor)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Right Column: Cash Input, Keypad, Change Due & Confirm */}
              <div className="flex flex-col space-y-4 overflow-y-auto px-5 py-4">
                {/* Cash Received Input */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="cash-received"
                      className="text-sm font-medium text-[#30241F]">
                      รับเงินสด (บาท ฿)
                    </label>
                    <button
                      type="button"
                      disabled={isPending || totalMinor <= 0}
                      onClick={() => {
                        setErrorMessage(null);
                        resetPendingRequestId();
                        setCashInput(minorToBahtInput(totalMinor));
                      }}
                      className="min-h-[32px] cursor-pointer rounded-[8px] border border-[#E5DFD9] bg-[#F8F6F3] px-3 text-xs font-semibold text-[#793E25] transition-colors hover:border-[#CBB9AC] hover:bg-[#F0E0D4]/60 disabled:opacity-40">
                      รับเงินพอดี ({formatThb(totalMinor)})
                    </button>
                  </div>

                  <input
                    id="cash-received"
                    type="text"
                    inputMode="decimal"
                    placeholder="0.00"
                    value={cashInput}
                    disabled={isPending}
                    onChange={(e) => {
                      setErrorMessage(null);
                      resetPendingRequestId();
                      setCashInput(e.target.value);
                    }}
                    className="min-h-[50px] w-full rounded-[12px] border border-[#E5DFD9] bg-[#F8F6F3] px-4 py-2.5 text-right text-xl font-bold text-[#30241F] tabular-nums placeholder:font-normal placeholder:text-[#71665F] focus:border-[#793E25] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#793E25]/25 disabled:opacity-60"
                  />
                </div>

                {/* Numeric Keypad */}
                <div className="rounded-[14px] border border-[#E5DFD9] bg-[#F8F6F3] p-2.5">
                  <div className="grid grid-cols-3 gap-2">
                    {["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0"].map(
                      (key) => (
                        <button
                          key={key}
                          type="button"
                          disabled={isPending}
                          onClick={() => handleKeypadPress(key)}
                          className="flex h-12 cursor-pointer items-center justify-center rounded-[10px] border border-[#E5DFD9] bg-white text-lg font-bold text-[#30241F] shadow-[0_1px_2px_rgb(48_36_31/5%)] transition-colors hover:border-[#CBB9AC] hover:bg-[#F0E0D4]/50 active:bg-[#F0E0D4] disabled:opacity-40">
                          {key}
                        </button>
                      ),
                    )}
                    <button
                      type="button"
                      aria-label="ลบตัวเลข"
                      disabled={isPending}
                      onClick={() => handleKeypadPress("BACKSPACE")}
                      className="flex h-12 cursor-pointer items-center justify-center rounded-[10px] border border-[#E5DFD9] bg-white text-[#30241F] shadow-[0_1px_2px_rgb(48_36_31/5%)] transition-colors hover:border-[#CBB9AC] hover:bg-[#F0E0D4]/50 active:bg-[#F0E0D4] disabled:opacity-40">
                      <Delete size={20} strokeWidth={2} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Change Due */}
                <div className="flex items-center justify-between rounded-[12px] bg-[#F8F6F3] px-4 py-2.5 text-sm">
                  <span className="font-medium text-[#71665F]">เงินทอน</span>
                  <span
                    className={`text-lg font-bold tabular-nums ${
                      changePreviewMinor === null
                        ? "text-[#71665F]"
                        : changePreviewMinor >= 0
                          ? "text-[#28632D]"
                          : "text-[#A32F35]"
                    }`}>
                    {changePreviewMinor !== null
                      ? formatThb(changePreviewMinor)
                      : "฿0.00"}
                  </span>
                </div>

                {errorMessage && (
                  <div
                    role="alert"
                    className="rounded-[12px] border border-[#A32F35]/25 bg-[#FBE8E8] px-3.5 py-2.5 text-sm font-medium text-[#A32F35]">
                    {errorMessage}
                  </div>
                )}

                {/* Confirm Payment Button */}
                <button
                  type="button"
                  disabled={
                    isPending ||
                    cashierShiftMissing ||
                    parsedCashMinor === null ||
                    parsedCashMinor < totalMinor
                  }
                  onClick={handleCheckout}
                  className="mt-auto flex min-h-[54px] w-full cursor-pointer items-center justify-center gap-2 rounded-[12px] bg-[#793E25] px-4 py-3 text-base font-bold text-white shadow-sm transition-colors hover:bg-[#65321E] disabled:cursor-not-allowed disabled:opacity-45">
                  <span>
                    {isPending
                      ? "กำลังชำระเงิน..."
                      : `ยืนยันการชำระเงิน · ${formatThb(totalMinor)}`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Clear Cart Confirmation Dialog */}
      {isClearConfirmOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#30241F]/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="clear-cart-dialog-title"
            className="w-full max-w-sm space-y-4 rounded-[16px] border border-[#E5DFD9] bg-white p-6 shadow-xl">
            <h3
              id="clear-cart-dialog-title"
              className="text-lg font-bold text-[#30241F]">
              ล้างตะกร้าสินค้า?
            </h3>
            <p className="text-sm text-[#71665F]">
              รายการสินค้าทั้งหมด {totalItems} ชิ้นและจำนวนเงินสดที่กรอกไว้จะถูกลบออกจากตะกร้าปัจจุบัน
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setIsClearConfirmOpen(false)}
                className="min-h-[42px] cursor-pointer rounded-[10px] border border-[#E5DFD9] bg-white px-4 py-2 text-sm font-medium text-[#30241F] transition-colors hover:bg-[#F8F6F3]">
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={confirmClearCart}
                className="min-h-[42px] cursor-pointer rounded-[10px] bg-[#A32F35] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#87252A]">
                ยืนยันล้างตะกร้า
              </button>
            </div>
          </div>
        </div>
      )}

      {receipt && (
        <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
      )}
    </div>
  );
}
