"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Folder,
  History,
  ImagePlus,
  ListFilter,
  Package,
  PackagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { CategoryDTO } from "@/modules/categories/service";
import {
  DEFAULT_LOCALE,
  DEFAULT_TIMEZONE,
  formatThb,
  minorToBahtInput,
  parseBahtToMinor,
} from "@/lib/currency";
import {
  adjustStockAction,
  createConversionRuleAction,
  executeStockConversionAction,
  getInventoryMovementsAction,
  setConversionRuleActiveAction,
} from "@/modules/inventory/actions";
import type {
  ConversionRuleDTO,
  StockConversionDTO,
} from "@/modules/inventory/conversion";
import type { InventoryMovementDTO } from "@/modules/inventory/service";
import {
  createProductAction,
  setProductActiveAction,
  updateProductAction,
} from "@/modules/products/actions";
import type { ActionResult } from "@/lib/server/errors";
import type { ProductDTO, ProductListResult } from "@/modules/products/service";
import CategoriesPanel from "./CategoriesPanel";
import ProductThumbnail from "./ProductThumbnail";
import StatusPill from "./StatusPill";

interface ProductsClientProps {
  valued?: boolean;
  initialData: ProductListResult;
  initialSearch: string;
  initialActiveFilter: "all" | "active" | "inactive";
  conversionRules: ConversionRuleDTO[];
  stockConversions: StockConversionDTO[];
  allActiveProducts: ProductDTO[];
  categories: CategoryDTO[];
}

type ActiveTab = "products" | "categories" | "conversions";

const TABS: ReadonlyArray<{
  id: ActiveTab;
  label: string;
  Icon: typeof Package;
}> = [
  { id: "products", label: "สินค้า", Icon: Package },
  { id: "categories", label: "หมวดหมู่", Icon: Folder },
  { id: "conversions", label: "แปลงหน่วยสต็อก", Icon: ArrowLeftRight },
];

const ADD_LABELS: Record<ActiveTab, string> = {
  products: "เพิ่มสินค้า",
  categories: "เพิ่มหมวดหมู่",
  conversions: "เพิ่มกฎการแปลงหน่วย",
};

const CONTROL_BASE =
  "h-10 rounded-[10px] border border-[#E5DFD9] bg-white text-sm text-[#30241F] transition-colors hover:border-[#CFC5BC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#793E25]";

const INPUT_BASE =
  "w-full rounded-[10px] border border-[#E5DFD9] bg-white px-3 py-2 text-sm text-[#30241F] placeholder:text-[#71665F] transition-colors hover:border-[#CFC5BC] focus:border-[#793E25] focus:outline-none focus:ring-2 focus:ring-[#793E25]/20 disabled:bg-[#F8F6F3] disabled:opacity-60";

const ICON_ACTION_BASE =
  "inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] text-[#5F554F] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#793E25] disabled:cursor-not-allowed disabled:opacity-45";

function StockBadge({
  stockQty,
  reservedQty = 0,
  availableQty = stockQty,
  isBundle,
  lowStockThreshold,
  unitName,
}: {
  stockQty: number;
  reservedQty?: number;
  availableQty?: number;
  isBundle?: boolean;
  lowStockThreshold: number;
  unitName: string;
}) {
  const isOut = availableQty <= 0;
  const isLow = !isOut && availableQty <= lowStockThreshold;

  return (
    <span className="grid gap-0.5">
      <span className={`inline-flex items-center justify-center gap-1.5 font-medium tabular-nums ${
        isOut
          ? "text-[#A32F35]"
          : isLow
            ? "text-[#99500F]"
            : "text-[#30241F]"
      }`}>
        <span>พร้อมขาย {availableQty.toLocaleString(DEFAULT_LOCALE)} {unitName}</span>
        {isOut && (
          <span className="rounded-full bg-[#FBE8E8] px-2 py-0.5 text-[11px] font-semibold text-[#A32F35]">
            ไม่มีพร้อมขาย
          </span>
        )}
        {isLow && (
          <span className="rounded-full bg-[#FFF1DF] px-2 py-0.5 text-[11px] font-semibold text-[#99500F]">
            ใกล้หมด
          </span>
        )}
      </span>
      {!isBundle && (
        <span className="text-xs text-[#71665F] tabular-nums">
          คงเหลือจริง {stockQty.toLocaleString(DEFAULT_LOCALE)} · จอง {reservedQty.toLocaleString(DEFAULT_LOCALE)}
        </span>
      )}
    </span>
  );
}

export default function ProductsClient({
  valued = false,
  initialData,
  initialSearch,
  initialActiveFilter,
  conversionRules,
  stockConversions,
  allActiveProducts,
  categories,
}: ProductsClientProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<ActiveTab>("products");
  const tabRefs = useRef<Record<ActiveTab, HTMLButtonElement | null>>({
    products: null,
    categories: null,
    conversions: null,
  });
  const conversionSourceRef = useRef<HTMLSelectElement | null>(null);
  const [categoryForm, setCategoryForm] = useState<"create" | CategoryDTO | null>(null);

  const [search, setSearch] = useState(initialSearch);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [activeFilter, setActiveFilter] = useState<"all" | "active" | "inactive">(
    initialActiveFilter,
  );
  useEffect(() => {
    function restoreSearchFromUrl() {
      clearTimeout(searchTimer.current);
      const params = new URLSearchParams(window.location.search);
      setSearch(params.get("search") ?? "");
      const status = params.get("status");
      setActiveFilter(status === "active" || status === "inactive" ? status : "all");
    }

    window.addEventListener("popstate", restoreSearchFromUrl);
    return () => {
      window.removeEventListener("popstate", restoreSearchFromUrl);
      clearTimeout(searchTimer.current);
    };
  }, []);

  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Add / Edit Product modal state
  const [formMode, setFormMode] = useState<"closed" | "create" | "edit">("closed");
  const [editingProduct, setEditingProduct] = useState<ProductDTO | null>(null);
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [priceBaht, setPriceBaht] = useState("");
  const [openingStock, setOpeningStock] = useState("0");
  const [openingValue, setOpeningValue] = useState("");
  const [addedValue, setAddedValue] = useState("");
  const [unitName, setUnitName] = useState("pcs");
  const [variantGroup, setVariantGroup] = useState("");
  const [lowStockThreshold, setLowStockThreshold] = useState("5");
  const [imageUrl, setImageUrl] = useState("");
  const [selectedImage, setSelectedImage] = useState<{ file: File; preview: string } | null>(null);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);
  useEffect(() => () => {
    if (selectedImage) URL.revokeObjectURL(selectedImage.preview);
  }, [selectedImage]);

  // Stock adjustment & movement history modal state
  const [stockTarget, setStockTarget] = useState<ProductDTO | null>(null);
  const [deltaInput, setDeltaInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");
  const [movements, setMovements] = useState<InventoryMovementDTO[]>([]);
  const [loadingMovements, setLoadingMovements] = useState(false);
  const [stockModalFeedback, setStockModalFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Stock conversion rule & execution state
  const [convSourceProductId, setConvSourceProductId] = useState("");
  const [convTargetProductId, setConvTargetProductId] = useState("");
  const [convOutputQty, setConvOutputQty] = useState("1");
  const [execRuleId, setExecRuleId] = useState("");
  const [execSourceQty, setExecSourceQty] = useState("1");
  const [execReason, setExecReason] = useState("");
  const conversionRequestIdRef = useRef<string | null>(null);

  // Close active modal on Escape
  useEffect(() => {
    if (formMode === "closed" && !stockTarget) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (formMode !== "closed" && !isPending) {
          setSelectedImage(null);
          setFormMode("closed");
          setModalError(null);
        } else if (stockTarget) {
          setStockTarget(null);
          setStockModalFeedback(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [formMode, isPending, stockTarget]);

  const productsById = useMemo(() => {
    const map = new Map<string, ProductDTO>();
    for (const p of initialData.items) {
      map.set(p.id, p);
    }
    for (const p of allActiveProducts) {
      map.set(p.id, p);
    }
    return map;
  }, [initialData.items, allActiveProducts]);

  const activeConversionRules = useMemo(
    () => conversionRules.filter((rule) => rule.active),
    [conversionRules],
  );

  const productCategoryOptions = categories.filter(
    (item) => item.active || item.id === editingProduct?.categoryId,
  );

  const hasActiveFilters =
    initialSearch.trim().length > 0 || initialActiveFilter !== "all";

  const formatProductLabel = (productId: string) => {
    const p = productsById.get(productId);
    if (!p) return productId;
    return `${p.sku} · ${p.name} (${p.unitName})`;
  };

  const resetConversionRequestId = () => {
    conversionRequestIdRef.current = null;
  };

  const navigateWithQuery = (
    nextSearch: string,
    nextFilter: "all" | "active" | "inactive",
    nextPage: number,
  ) => {
    clearTimeout(searchTimer.current);
    const params = new URLSearchParams();
    if (nextSearch.trim()) params.set("search", nextSearch.trim());
    if (nextFilter !== "all") params.set("status", nextFilter);
    if (nextPage > 1) params.set("page", String(nextPage));
    const qs = params.toString();
    startTransition(() => {
      router.push(qs ? `/products?${qs}` : "/products");
    });
  };

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = TABS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = TABS[nextIndex];
    setActiveTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  const openCreateModal = () => {
    setFeedback(null);
    setModalError(null);
    setEditingProduct(null);
    setSku("");
    setName("");
    setCategoryId("");
    setPriceBaht("");
    setOpeningStock("0");
    setOpeningValue("");
    setUnitName("pcs");
    setVariantGroup("");
    setLowStockThreshold("5");
    setSelectedImage(null);
    setImageUrl("");
    setImageUploadError(null);
    setFormMode("create");
  };

  const openEditModal = (product: ProductDTO) => {
    setFeedback(null);
    setModalError(null);
    setEditingProduct(product);
    setSku(product.sku);
    setName(product.name);
    setCategoryId(product.categoryId);
    setPriceBaht(minorToBahtInput(product.priceMinor));
    setUnitName(product.unitName);
    setVariantGroup(product.variantGroup ?? "");
    setLowStockThreshold(String(product.lowStockThreshold));
    setSelectedImage(null);
    setImageUrl(product.imageUrl ?? "");
    setImageUploadError(null);
    setFormMode("edit");
  };

  const handleImageFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type) ||
        file.size < 1 || file.size > 2 * 1024 * 1024) {
      setImageUploadError("กรุณาเลือกรูป JPG, PNG, WebP หรือ GIF ขนาดไม่เกิน 2 MB");
      return;
    }
    setImageUploadError(null);
    setSelectedImage({ file, preview: URL.createObjectURL(file) });
  };

  async function saveProductWithImage(
    mode: "create" | "edit",
    input: Parameters<typeof createProductAction>[0] | Parameters<typeof updateProductAction>[0],
    file: File,
  ): Promise<ActionResult<ProductDTO>> {
    const body = new FormData();
    body.append("mode", mode);
    body.append("product", JSON.stringify({ ...input, imageUrl: null }));
    body.append("file", file);
    try {
      const response = await fetch("/api/products/upload", { method: "POST", body });
      const result = await response.json() as ActionResult<ProductDTO>;
      if (result && typeof result.ok === "boolean") return result;
    } catch {
      // Keep the selected file available for retry.
    }
    return { ok: false, code: "INTERNAL_ERROR", message: "บันทึกสินค้าและรูปภาพไม่สำเร็จ กรุณาลองใหม่" };
  }

  const openStockModal = (product: ProductDTO) => {
    setFeedback(null);
    setStockModalFeedback(null);
    setStockTarget(product);
    setDeltaInput("");
    setReasonInput("");
    setAddedValue("");
    setMovements([]);
    setLoadingMovements(true);

    startTransition(async () => {
      const res = await getInventoryMovementsAction(product.id);
      setLoadingMovements(false);
      if (res.ok) {
        setMovements(res.data);
      } else {
        setStockModalFeedback({ type: "error", text: res.message });
      }
    });
  };

  const handleSubmitProduct = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setModalError(null);

    if (!productCategoryOptions.some((item) => item.id === categoryId)) {
      setModalError("กรุณาเลือกหมวดหมู่สินค้า");
      return;
    }

    const priceMinor = parseBahtToMinor(priceBaht);
    if (priceMinor === null) {
      setModalError("กรุณากรอกราคาเป็นบาทให้ถูกต้อง (เช่น 165 หรือ 165.50)");
      return;
    }

    const parsedThreshold = Number.parseInt(lowStockThreshold, 10);
    if (!Number.isInteger(parsedThreshold) || parsedThreshold < 0) {
      setModalError("จุดแจ้งเตือนสต็อกต่ำต้องเป็นจำนวนเต็มที่มากกว่าหรือเท่ากับ 0");
      return;
    }

    const normalizedUnitName = unitName.trim() || "pcs";
    const normalizedVariantGroup = variantGroup.trim() || null;
    const normalizedImageUrl = imageUrl.trim() || null;

    startTransition(async () => {
      if (formMode === "create") {
        const parsedStock = Number.parseInt(openingStock, 10);
        if (!Number.isInteger(parsedStock) || parsedStock < 0) {
          setModalError("สต็อกเริ่มต้นต้องเป็นจำนวนเต็มที่มากกว่าหรือเท่ากับ 0");
          return;
        }

        const payload = {
          sku,
          name,
          categoryId,
          priceMinor,
          openingStock: parsedStock,
          openingValueMinor: valued && parsedStock ? parseBahtToMinor(openingValue) ?? undefined : undefined,
          unitName: normalizedUnitName,
          variantGroup: normalizedVariantGroup,
          lowStockThreshold: parsedThreshold,
          imageUrl: normalizedImageUrl,
        };
        const res = selectedImage
          ? await saveProductWithImage("create", payload, selectedImage.file)
          : await createProductAction(payload);

        if (!res.ok) {
          setModalError(res.message);
          return;
        }

        setSelectedImage(null);
        setFormMode("closed");
        setFeedback({
          type: "success",
          text: `เพิ่มสินค้า "${res.data.name}" (${res.data.sku}) เรียบร้อยแล้ว`,
        });
        router.refresh();
      } else if (formMode === "edit" && editingProduct) {
        const payload = {
          id: editingProduct.id,
          sku,
          name,
          categoryId,
          priceMinor,
          unitName: normalizedUnitName,
          variantGroup: normalizedVariantGroup,
          lowStockThreshold: parsedThreshold,
          imageUrl: normalizedImageUrl,
        };
        const res = selectedImage
          ? await saveProductWithImage("edit", payload, selectedImage.file)
          : await updateProductAction(payload);

        if (!res.ok) {
          setModalError(res.message);
          return;
        }

        setSelectedImage(null);
        setFormMode("closed");
        setFeedback({
          type: "success",
          text: `อัปเดตสินค้า "${res.data.name}" (${res.data.sku}) เรียบร้อยแล้ว`,
        });
        router.refresh();
      }
    });
  };

  const handleToggleActive = (product: ProductDTO) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await setProductActiveAction({
        id: product.id,
        active: !product.active,
      });
      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }
      setFeedback({
        type: "success",
        text: `${res.data.name} เปลี่ยนสถานะเป็น "${res.data.active ? "ใช้งานอยู่" : "ปิดใช้งาน"}" แล้ว`,
      });
      router.refresh();
    });
  };

  const handleAdjustStock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockTarget) return;
    setFeedback(null);
    setStockModalFeedback(null);

    const delta = Number.parseInt(deltaInput, 10);
    if (!Number.isInteger(delta) || delta === 0) {
      setStockModalFeedback({
        type: "error",
        text: "จำนวนที่ปรับต้องเป็นจำนวนเต็มที่ไม่ใช่ 0 (เช่น 10 หรือ -2)",
      });
      return;
    }

    startTransition(async () => {
      const res = await adjustStockAction({
        valueMinor: valued && stockTarget.stockQty === 0 && delta > 0 ? parseBahtToMinor(addedValue) ?? undefined : undefined,
        productId: stockTarget.id,
        delta,
        reason: reasonInput,
      });

      if (!res.ok) {
        setStockModalFeedback({ type: "error", text: res.message });
        return;
      }

      setStockTarget((prev) =>
        prev ? { ...prev, stockQty: res.data.stockQty } : null,
      );
      setMovements((prev) => [res.data.movement, ...prev]);
      setDeltaInput("");
      setReasonInput("");
      const message = `ปรับสต็อก "${stockTarget.name}" (${delta > 0 ? `+${delta}` : delta}) แล้ว คงเหลือใหม่: ${res.data.stockQty} ${stockTarget.unitName}`;
      setStockModalFeedback({ type: "success", text: message });
      setFeedback({ type: "success", text: message });
      router.refresh();
    });
  };

  const handleCreateConversionRule = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!convSourceProductId || !convTargetProductId) {
      setFeedback({
        type: "error",
        text: "กรุณาเลือกทั้งสินค้าต้นทางและสินค้าปลายทาง",
      });
      return;
    }

    if (convSourceProductId === convTargetProductId) {
      setFeedback({
        type: "error",
        text: "สินค้าต้นทางและสินค้าปลายทางต้องไม่เป็นรายการเดียวกัน",
      });
      return;
    }

    const outputQtyPerSource = Number.parseInt(convOutputQty, 10);
    if (!Number.isInteger(outputQtyPerSource) || outputQtyPerSource < 1) {
      setFeedback({
        type: "error",
        text: "จำนวนที่ได้ต่อ 1 หน่วยต้นทางต้องเป็นจำนวนเต็มบวก",
      });
      return;
    }

    startTransition(async () => {
      const res = await createConversionRuleAction({
        sourceProductId: convSourceProductId,
        targetProductId: convTargetProductId,
        outputQtyPerSource,
      });

      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }

      setConvSourceProductId("");
      setConvTargetProductId("");
      setConvOutputQty("1");
      setFeedback({
        type: "success",
        text: "สร้างกฎการแปลงหน่วยสต็อกเรียบร้อยแล้ว",
      });
      router.refresh();
    });
  };

  const handleToggleRuleActive = (rule: ConversionRuleDTO) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await setConversionRuleActiveAction({
        id: rule.id,
        active: !rule.active,
      });

      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }

      setFeedback({
        type: "success",
        text: `กฎการแปลงหน่วยเปลี่ยนสถานะเป็น "${res.data.active ? "ใช้งานอยู่" : "ปิดใช้งาน"}" แล้ว`,
      });
      router.refresh();
    });
  };

  const handleExecuteConversion = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!execRuleId) {
      setFeedback({
        type: "error",
        text: "กรุณาเลือกกฎการแปลงหน่วยที่ใช้งานอยู่",
      });
      return;
    }

    const sourceQty = Number.parseInt(execSourceQty, 10);
    if (!Number.isInteger(sourceQty) || sourceQty < 1) {
      setFeedback({
        type: "error",
        text: "จำนวนต้นทางต้องเป็นจำนวนเต็มบวก",
      });
      return;
    }

    const reason = execReason.trim();
    if (reason.length < 2) {
      setFeedback({
        type: "error",
        text: "กรุณาระบุเหตุผลในการแปลงหน่วยสต็อก",
      });
      return;
    }

    if (!conversionRequestIdRef.current) {
      conversionRequestIdRef.current = crypto.randomUUID();
    }
    const requestId = conversionRequestIdRef.current;

    startTransition(async () => {
      const res = await executeStockConversionAction({
        requestId,
        ruleId: execRuleId,
        sourceQty,
        reason,
      });

      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }

      resetConversionRequestId();
      setExecSourceQty("1");
      setExecReason("");
      setFeedback({
        type: "success",
        text: `แปลงสต็อก ${res.data.sourceQty} หน่วยต้นทาง เป็น ${res.data.targetQty} หน่วยปลายทางเรียบร้อยแล้ว`,
      });
      router.refresh();
    });
  };

  const formatTimestamp = (date: Date | string) =>
    new Date(date).toLocaleString(DEFAULT_LOCALE, {
      timeZone: DEFAULT_TIMEZONE,
    });

  const handleResetFilters = () => {
    setSearch("");
    setActiveFilter("all");
    navigateWithQuery("", "all", 1);
  };

  const handleToggleInactiveView = () => {
    const nextFilter = activeFilter === "inactive" ? "all" : "inactive";
    setActiveFilter(nextFilter);
    navigateWithQuery(search, nextFilter, 1);
  };

  const handleAdd = () => {
    if (activeTab === "products") {
      openCreateModal();
    } else if (activeTab === "categories") {
      setFeedback(null);
      setCategoryForm("create");
    } else {
      conversionSourceRef.current?.focus();
    }
  };

  return (
    <div className={`mx-auto flex w-full max-w-[1600px] flex-col px-4 py-5 sm:px-6 md:h-full md:min-h-[30rem] md:overflow-hidden lg:px-8 ${
      activeTab === "categories" ? "max-md:h-full max-md:min-h-[26rem] max-md:overflow-hidden" : ""
    }`}>
      {/* 1. Page Header */}
      <header className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-[#30241F] sm:text-[28px]">
          สินค้า
        </h1>

        <button
          type="button"
          onClick={handleAdd}
          className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-[10px] bg-[#793E25] px-4 py-2 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(48,36,31,0.12)] transition-colors hover:bg-[#65321E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#793E25]">
          <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
          <span>{ADD_LABELS[activeTab]}</span>
        </button>
      </header>

      {/* 2. Tab Navigation (only real supported features) */}
      <div className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="หมวดการจัดการสินค้า"
          className="scrollbar-subtle inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-[12px] border border-[#E5DFD9] bg-[#F1ECE7] p-1">
          {TABS.map(({ id, label, Icon }, index) => {
            const isSelected = activeTab === id;
            return (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[id] = el;
                }}
                type="button"
                role="tab"
                id={`products-tab-${id}`}
                aria-selected={isSelected}
                aria-controls={isSelected ? `products-panel-${id}` : undefined}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setActiveTab(id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                className={`relative inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-2 rounded-[9px] border px-3.5 py-1.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#793E25] ${
                  isSelected
                    ? "border-[#E5DFD9] bg-white text-[#30241F] shadow-[0_1px_2px_rgba(48,36,31,0.06)] after:absolute after:inset-x-3 after:bottom-0 after:border-b-2 after:border-[#793E25]"
                    : "border-transparent bg-transparent text-[#5F554F] hover:bg-white/60 hover:text-[#30241F]"
                }`}>
                <Icon
                  size={16}
                  strokeWidth={1.9}
                  aria-hidden="true"
                  className={isSelected ? "text-[#793E25]" : "text-[#71665F]"}
                />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Quiet real-data summary matching the clean hierarchy */}
        {activeTab === "products" && (
          <p className="hidden text-xs text-[#5F554F] tabular-nums xl:block">
            ทั้งหมด {initialData.stats.totalProducts} รายการ · ใช้งานอยู่{" "}
            {initialData.stats.activeProducts} · สต็อกรวม{" "}
            {initialData.stats.totalStock.toLocaleString(DEFAULT_LOCALE)} ·{" "}
            {initialData.stats.categoriesCount} หมวดหมู่
          </p>
        )}
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={`mb-4 flex shrink-0 items-start justify-between gap-3 rounded-[10px] border px-4 py-3 text-sm ${
            feedback.type === "success"
              ? "border-[#28632D]/25 bg-[#E1EDDE] text-[#1F4F23]"
              : "border-[#A32F35]/25 bg-[#FBE8E8] text-[#8A262B]"
          }`}>
          <span>{feedback.text}</span>
          <button
            type="button"
            aria-label="ปิดการแจ้งเตือน"
            onClick={() => setFeedback(null)}
            className="shrink-0 cursor-pointer rounded p-0.5 opacity-75 transition-opacity hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* TAB 1: Products Table */}
      {activeTab === "products" && (
        <div
          role="tabpanel"
          id="products-panel-products"
          aria-labelledby="products-tab-products"
          className="flex min-h-0 flex-1 flex-col">
          {/* 3. Action Toolbar */}
          <div className="mb-4 flex shrink-0 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                navigateWithQuery(search, activeFilter, 1);
              }}
              className="flex w-full items-center gap-2 lg:max-w-[380px]">
              <div className="relative min-w-0 flex-1">
                <Search
                  size={16}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#71665F]"
                />
                <input
                  type="text"
                  maxLength={100}
                  value={search}
                  onChange={(e) => {
                    const value = e.target.value;
                    setSearch(value);
                    clearTimeout(searchTimer.current);
                    if (!value.trim()) navigateWithQuery("", activeFilter, 1);
                    else searchTimer.current = setTimeout(() => navigateWithQuery(value, activeFilter, 1), 300);
                  }}
                  placeholder="ค้นหา"
                  aria-label="ค้นหาชื่อสินค้า SKU หรือหมวดหมู่"
                  className={`${CONTROL_BASE} w-full pl-9 pr-9 placeholder:text-[#71665F] focus:border-[#793E25] focus:outline-none focus:ring-2 focus:ring-[#793E25]/20`}
                />
                {search && (
                  <button
                    type="button"
                    aria-label="ล้างคำค้นหา"
                    onClick={() => {
                      setSearch("");
                      navigateWithQuery("", activeFilter, 1);
                    }}
                    className="absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[#71665F] hover:bg-[#F1ECE7] hover:text-[#30241F]">
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={isPending}
                className={`${CONTROL_BASE} inline-flex shrink-0 cursor-pointer items-center px-3.5 font-medium hover:bg-[#F8F6F3] disabled:opacity-60 sm:sr-only`}>
                ค้นหา
              </button>
            </form>

            <div
              role="group"
              aria-label="ตัวกรองและการดำเนินการ"
              className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={activeFilter === "inactive"}
                onClick={handleToggleInactiveView}
                className={`inline-flex h-10 cursor-pointer items-center gap-2 rounded-[10px] border px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#793E25] ${
                  activeFilter === "inactive"
                    ? "border-[#793E25] bg-[#F0E0D4] text-[#30241F]"
                    : "border-[#E5DFD9] bg-white text-[#30241F] hover:border-[#CFC5BC] hover:bg-[#F8F6F3]"
                }`}>
                <Archive
                  size={15}
                  aria-hidden="true"
                  className={
                    activeFilter === "inactive"
                      ? "text-[#793E25]"
                      : "text-[#5F554F]"
                  }
                />
                <span className="whitespace-nowrap">
                  แสดงรายการที่ปิดใช้งาน
                </span>
              </button>

              <div className="relative inline-flex items-center">
                <ListFilter
                  size={15}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 text-[#5F554F]"
                />
                <select
                  aria-label="กรองตามสถานะสินค้า"
                  value={activeFilter}
                  onChange={(e) => {
                    const next = e.target.value as "all" | "active" | "inactive";
                    setActiveFilter(next);
                    navigateWithQuery(search, next, 1);
                  }}
                  className={`${CONTROL_BASE} cursor-pointer appearance-none pl-9 pr-8 font-medium hover:bg-[#F8F6F3]`}>
                  <option value="all">สถานะ: ทั้งหมด</option>
                  <option value="active">สถานะ: ใช้งานอยู่</option>
                  <option value="inactive">สถานะ: ปิดใช้งาน</option>
                </select>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 text-[10px] text-[#5F554F]">
                  ▼
                </span>
              </div>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className={`${CONTROL_BASE} inline-flex cursor-pointer items-center gap-1.5 px-3 font-medium text-[#793E25] hover:bg-[#F0E0D4]/50`}>
                  <RotateCcw size={14} aria-hidden="true" />
                  <span className="whitespace-nowrap">ล้างตัวกรอง</span>
                </button>
              )}

              <Link
                href="/receiving"
                className={`${CONTROL_BASE} inline-flex items-center gap-2 px-3.5 font-medium hover:bg-[#F8F6F3]`}>
                <PackagePlus
                  size={15}
                  aria-hidden="true"
                  className="text-[#5F554F]"
                />
                <span className="whitespace-nowrap">รับสินค้าเข้า</span>
              </Link>
            </div>
          </div>

          {/* 4. Product Data Table Card (Independent Scroll Container) */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-[#E5DFD9] bg-white shadow-[0_1px_3px_rgba(48,36,31,0.04)]">
            {initialData.items.length > 0 ? (
              <>
                {/* Desktop / Tablet Data Table (>= 768px) with Sticky Header */}
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="ตารางรายการสินค้า"
                  className="hidden min-h-0 flex-1 overflow-auto scroll-pt-[45px] md:block focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#793E25]">
                  <table className="w-full min-w-[780px] border-separate border-spacing-0 text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-[#F5F1ED]">
                      <tr>
                        <th
                          scope="col"
                          className="border-b border-[#E5DFD9] bg-[#F5F1ED] px-4 py-3 text-[13px] font-medium whitespace-nowrap text-[#5F554F]">
                          สินค้า
                        </th>
                        <th
                          scope="col"
                          className="border-b border-[#E5DFD9] bg-[#F5F1ED] px-4 py-3 text-[13px] font-medium whitespace-nowrap text-[#5F554F]">
                          SKU
                        </th>
                        <th
                          scope="col"
                          className="border-b border-[#E5DFD9] bg-[#F5F1ED] px-4 py-3 text-[13px] font-medium whitespace-nowrap text-[#5F554F]">
                          หมวดหมู่
                        </th>
                        <th
                          scope="col"
                          className="border-b border-[#E5DFD9] bg-[#F5F1ED] px-4 py-3 text-center text-[13px] font-medium whitespace-nowrap text-[#5F554F]">
                          กลุ่มตัวเลือก
                        </th>
                        <th
                          scope="col"
                          className="border-b border-[#E5DFD9] bg-[#F5F1ED] px-4 py-3 text-right text-[13px] font-medium whitespace-nowrap text-[#5F554F]">
                          ราคา
                        </th>
                        <th
                          scope="col"
                          className="border-b border-[#E5DFD9] bg-[#F5F1ED] px-4 py-3 text-center text-[13px] font-medium whitespace-nowrap text-[#5F554F]">
                          สต็อกสินค้า
                        </th>
                        <th
                          scope="col"
                          className="border-b border-[#E5DFD9] bg-[#F5F1ED] px-4 py-3 text-center text-[13px] font-medium whitespace-nowrap text-[#5F554F]">
                          สถานะ
                        </th>
                        <th
                          scope="col"
                          className="border-b border-[#E5DFD9] bg-[#F5F1ED] px-4 py-3 text-right text-[13px] font-medium whitespace-nowrap text-[#5F554F]">
                          การดำเนินการ
                        </th>
                      </tr>
                    </thead>

                    <tbody
                      className={`transition-opacity [&>tr:last-child>td]:border-b-0 ${
                        isPending ? "opacity-65" : "opacity-100"
                      }`}>
                      {initialData.items.map((product) => (
                        <tr
                          key={product.id}
                          className="bg-white transition-colors hover:bg-[#FAF7F4]">
                          <td className="border-b border-[#EFEAE5] px-4 py-3.5">
                            <div className="flex min-w-[200px] items-center gap-3">
                              <ProductThumbnail
                                name={product.name}
                                imageUrl={product.imageUrl}
                              />
                              <div className="min-w-0">
                                <span className="block truncate font-semibold text-[#30241F]">
                                  {product.name}
                                </span>
                                {product.isBundle && (
                                  <span className="mt-0.5 inline-block rounded bg-[#F0E0D4] px-1.5 py-0.5 text-[11px] font-medium text-[#793E25]">
                                    สินค้าชุด
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="border-b border-[#EFEAE5] px-4 py-3.5 font-mono text-xs whitespace-nowrap text-[#5F554F]">
                            {product.sku}
                          </td>

                          <td className="border-b border-[#EFEAE5] px-4 py-3.5 whitespace-nowrap text-[#5F554F]">
                            {product.category}
                          </td>

                          <td className="border-b border-[#EFEAE5] px-4 py-3.5 text-center whitespace-nowrap">
                            {product.variantGroup ? (
                              <span className="inline-block rounded-md bg-[#F5EFEA] px-2 py-0.5 text-xs font-medium text-[#65321E]">
                                {product.variantGroup}
                              </span>
                            ) : (
                              <span className="text-[#9A8F88]">—</span>
                            )}
                          </td>

                          <td className="border-b border-[#EFEAE5] px-4 py-3.5 text-right font-semibold whitespace-nowrap text-[#30241F] tabular-nums">
                            {formatThb(product.priceMinor)}
                          </td>

                          <td className="border-b border-[#EFEAE5] px-4 py-3.5 text-center whitespace-nowrap">
                            <StockBadge
                              stockQty={product.stockQty}
                              reservedQty={product.reservedQty}
                              availableQty={product.availableQty}
                              isBundle={product.isBundle}
                              lowStockThreshold={product.lowStockThreshold}
                              unitName={product.unitName}
                            />
                          </td>

                          <td className="border-b border-[#EFEAE5] px-4 py-3.5 text-center whitespace-nowrap">
                            <StatusPill active={product.active} />
                          </td>

                          <td className="border-b border-[#EFEAE5] px-4 py-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => openEditModal(product)}
                                aria-label={`แก้ไข ${product.name}`}
                                title="แก้ไขสินค้า"
                                className={`${ICON_ACTION_BASE} hover:bg-[#F0E0D4]/70 hover:text-[#793E25]`}>
                                <Pencil size={16} strokeWidth={1.85} aria-hidden="true" />
                              </button>

                              <button
                                type="button"
                                onClick={() => openStockModal(product)}
                                aria-label={`ปรับสต็อกและประวัติ ${product.name}`}
                                title="ปรับสต็อก / ประวัติ"
                                className={`${ICON_ACTION_BASE} hover:bg-[#E1EDDE] hover:text-[#28632D]`}>
                                <History size={16} strokeWidth={1.85} aria-hidden="true" />
                              </button>

                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => handleToggleActive(product)}
                                aria-label={
                                  product.active
                                    ? `ปิดใช้งาน ${product.name}`
                                    : `เปิดใช้งาน ${product.name}`
                                }
                                title={product.active ? "ปิดใช้งาน" : "เปิดใช้งาน"}
                                className={`${ICON_ACTION_BASE} ${
                                  product.active
                                    ? "hover:bg-[#FBE8E8] hover:text-[#A32F35]"
                                    : "hover:bg-[#E1EDDE] hover:text-[#28632D]"
                                }`}>
                                {product.active ? (
                                  <Archive size={16} strokeWidth={1.85} aria-hidden="true" />
                                ) : (
                                  <ArchiveRestore
                                    size={16}
                                    strokeWidth={1.85}
                                    aria-hidden="true"
                                  />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Stacked List (< 768px) to avoid horizontal overflow */}
                <ul
                  className={`divide-y divide-[#EFEAE5] md:hidden ${
                    isPending ? "opacity-65" : "opacity-100"
                  }`}>
                  {initialData.items.map((product) => (
                    <li key={product.id} className="space-y-3 bg-white p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <ProductThumbnail
                            name={product.name}
                            imageUrl={product.imageUrl}
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-[#30241F]">
                              {product.name}
                            </p>
                            <p className="mt-0.5 truncate font-mono text-xs text-[#5F554F]">
                              {product.sku} · {product.category}
                            </p>
                          </div>
                        </div>
                        <StatusPill active={product.active} />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="font-bold text-[#30241F] tabular-nums">
                          {formatThb(product.priceMinor)}
                        </span>
                        <StockBadge
                          stockQty={product.stockQty}
                          reservedQty={product.reservedQty}
                          availableQty={product.availableQty}
                          isBundle={product.isBundle}
                          lowStockThreshold={product.lowStockThreshold}
                          unitName={product.unitName}
                        />
                      </div>

                      {(product.variantGroup || product.isBundle) && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {product.variantGroup && (
                            <span className="rounded-md bg-[#F5EFEA] px-2 py-0.5 text-xs font-medium text-[#65321E]">
                              {product.variantGroup}
                            </span>
                          )}
                          {product.isBundle && (
                            <span className="rounded-md bg-[#F0E0D4] px-2 py-0.5 text-xs font-medium text-[#793E25]">
                              สินค้าชุด
                            </span>
                          )}
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-1.5 border-t border-[#F1ECE7] pt-2.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(product)}
                          className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#E5DFD9] bg-white px-3 text-xs font-medium text-[#30241F] hover:bg-[#F8F6F3]">
                          <Pencil size={14} aria-hidden="true" />
                          <span>แก้ไข</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openStockModal(product)}
                          className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#E5DFD9] bg-white px-3 text-xs font-medium text-[#28632D] hover:bg-[#E1EDDE]/60">
                          <History size={14} aria-hidden="true" />
                          <span>สต็อก</span>
                        </button>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleToggleActive(product)}
                          className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#E5DFD9] bg-white px-3 text-xs font-medium disabled:opacity-50 ${
                            product.active
                              ? "text-[#A32F35] hover:bg-[#FBE8E8]/60"
                              : "text-[#28632D] hover:bg-[#E1EDDE]/60"
                          }`}>
                          {product.active ? (
                            <>
                              <Archive size={14} aria-hidden="true" />
                              <span>ปิดใช้งาน</span>
                            </>
                          ) : (
                            <>
                              <ArchiveRestore size={14} aria-hidden="true" />
                              <span>เปิดใช้งาน</span>
                            </>
                          )}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              /* Empty State centered in the remaining table card height */
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-14 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#F5F1ED] text-[#71665F]">
                  <Package size={22} aria-hidden="true" />
                </div>
                <p className="text-sm font-semibold text-[#30241F]">
                  {hasActiveFilters
                    ? "ไม่พบสินค้าที่ตรงกับตัวกรอง"
                    : "ยังไม่มีรายการสินค้า"}
                </p>
                <p className="mt-1 text-xs text-[#5F554F]">
                  {hasActiveFilters
                    ? "ลองเปลี่ยนคำค้นหาหรือล้างตัวกรองเพื่อดูรายการทั้งหมด"
                    : "กดปุ่ม \"เพิ่มสินค้า\" ด้านขวาบนเพื่อเริ่มต้นเพิ่มสินค้าแรกของคุณ"}
                </p>
                <div className="mt-4">
                  {hasActiveFilters ? (
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className={`${CONTROL_BASE} inline-flex cursor-pointer items-center gap-1.5 px-4 font-medium hover:bg-[#F8F6F3]`}>
                      <RotateCcw size={14} aria-hidden="true" />
                      <span>ล้างตัวกรอง</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={openCreateModal}
                      className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[10px] bg-[#793E25] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#65321E]">
                      <Plus size={16} aria-hidden="true" />
                      <span>เพิ่มสินค้า</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Table Footer: Summary & Pagination (always visible at bottom of card) */}
            <div className="flex shrink-0 flex-col gap-3 border-t border-[#E5DFD9] bg-[#FAF8F6] px-4 py-3 text-xs text-[#5F554F] sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
                <span>
                  แสดง {initialData.items.length} จาก {initialData.totalCount}{" "}
                  รายการ
                </span>
                <span aria-hidden="true" className="text-[#CFC5BC] xl:hidden">
                  ·
                </span>
                <span className="xl:hidden">
                  ใช้งานอยู่ {initialData.stats.activeProducts}
                </span>
                <span aria-hidden="true" className="text-[#CFC5BC] xl:hidden">
                  ·
                </span>
                <span className="xl:hidden">
                  สต็อกรวม{" "}
                  {initialData.stats.totalStock.toLocaleString(DEFAULT_LOCALE)}
                </span>
                <span aria-hidden="true" className="text-[#CFC5BC] xl:hidden">
                  ·
                </span>
                <span className="xl:hidden">
                  {initialData.stats.categoriesCount} หมวดหมู่
                </span>
              </div>

              {initialData.totalPages > 1 && (
                <div className="flex items-center gap-2 self-end sm:self-auto">
                  <span className="tabular-nums">
                    หน้า {initialData.page} / {initialData.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={initialData.page <= 1 || isPending || search.trim() !== initialSearch}
                    onClick={() =>
                      navigateWithQuery(initialSearch, initialActiveFilter, initialData.page - 1)
                    }
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[8px] border border-[#E5DFD9] bg-white px-2.5 text-xs font-medium text-[#30241F] transition-colors hover:bg-[#F8F6F3] disabled:cursor-not-allowed disabled:opacity-45">
                    <ChevronLeft size={14} aria-hidden="true" />
                    <span>ก่อนหน้า</span>
                  </button>
                  <button
                    type="button"
                    disabled={
                      initialData.page >= initialData.totalPages || isPending || search.trim() !== initialSearch
                    }
                    onClick={() =>
                      navigateWithQuery(initialSearch, initialActiveFilter, initialData.page + 1)
                    }
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[8px] border border-[#E5DFD9] bg-white px-2.5 text-xs font-medium text-[#30241F] transition-colors hover:bg-[#F8F6F3] disabled:cursor-not-allowed disabled:opacity-45">
                    <span>ถัดไป</span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === "categories" && (
        <CategoriesPanel
          categories={categories}
          categoryForm={categoryForm}
          onOpenEdit={(category) => {
            setFeedback(null);
            setCategoryForm(category);
          }}
          onCloseForm={() => setCategoryForm(null)}
          onFeedback={setFeedback}
        />
      )}

      {/* Stock Conversions */}
      {activeTab === "conversions" && (
        <div
          role="tabpanel"
          id="products-panel-conversions"
          aria-labelledby="products-tab-conversions"
          className="min-h-0 flex-1 space-y-5 overflow-y-auto pb-2 pr-1">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Create Conversion Rule */}
            <form
              onSubmit={handleCreateConversionRule}
              className="space-y-4 rounded-[14px] border border-[#E5DFD9] bg-white p-5 shadow-[0_1px_3px_rgba(48,36,31,0.04)]">
              <div>
                <h2 className="text-base font-bold text-[#30241F]">
                  สร้างกฎการแปลงหน่วย
                </h2>
                <p className="mt-0.5 text-xs text-[#5F554F]">
                  กำหนดอัตราส่วนจากสินค้าต้นทาง (เช่น กล่อง) เป็นสินค้าปลายทาง
                  (เช่น ชิ้น)
                </p>
              </div>

              <div>
                <label
                  htmlFor="conv-source-sku"
                  className="mb-1 block text-xs font-semibold text-[#30241F]">
                  สินค้าต้นทาง (Source SKU)
                </label>
                <select
                  id="conv-source-sku"
                  ref={conversionSourceRef}
                  value={convSourceProductId}
                  onChange={(e) => setConvSourceProductId(e.target.value)}
                  disabled={isPending}
                  required
                  className={INPUT_BASE}>
                  <option value="">เลือกสินค้าต้นทาง...</option>
                  {allActiveProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} · {p.name} ({p.unitName})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="conv-target-sku"
                  className="mb-1 block text-xs font-semibold text-[#30241F]">
                  สินค้าปลายทาง (Target SKU)
                </label>
                <select
                  id="conv-target-sku"
                  value={convTargetProductId}
                  onChange={(e) => setConvTargetProductId(e.target.value)}
                  disabled={isPending}
                  required
                  className={INPUT_BASE}>
                  <option value="">เลือกสินค้าปลายทาง...</option>
                  {allActiveProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} · {p.name} ({p.unitName})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="conv-output-qty"
                  className="mb-1 block text-xs font-semibold text-[#30241F]">
                  จำนวนที่ได้ต่อ 1 หน่วยต้นทาง
                </label>
                <input
                  id="conv-output-qty"
                  type="number"
                  min={1}
                  step={1}
                  required
                  value={convOutputQty}
                  onChange={(e) => setConvOutputQty(e.target.value)}
                  disabled={isPending}
                  className={INPUT_BASE}
                />
              </div>

              <button
                type="submit"
                disabled={isPending}
                className="inline-flex h-10 cursor-pointer items-center justify-center rounded-[10px] bg-[#793E25] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#65321E] disabled:opacity-50">
                {isPending ? "กำลังบันทึก..." : "เพิ่มกฎการแปลงหน่วย"}
              </button>
            </form>

            {/* Execute Stock Conversion */}
            <form
              onSubmit={handleExecuteConversion}
              className="space-y-4 rounded-[14px] border border-[#E5DFD9] bg-white p-5 shadow-[0_1px_3px_rgba(48,36,31,0.04)]">
              <div>
                <h2 className="text-base font-bold text-[#30241F]">
                  ดำเนินการแปลงสต็อก
                </h2>
                <p className="mt-0.5 text-xs text-[#5F554F]">
                  ตัดสต็อกต้นทางและเพิ่มสต็อกปลายทางแบบอะตอมมิกพร้อมบันทึกประวัติ
                </p>
              </div>

              <div>
                <label
                  htmlFor="exec-rule-id"
                  className="mb-1 block text-xs font-semibold text-[#30241F]">
                  กฎการแปลงหน่วย
                </label>
                <select
                  id="exec-rule-id"
                  value={execRuleId}
                  onChange={(e) => {
                    setExecRuleId(e.target.value);
                    resetConversionRequestId();
                  }}
                  disabled={isPending}
                  required
                  className={INPUT_BASE}>
                  <option value="">เลือกกฎที่ใช้งานอยู่...</option>
                  {activeConversionRules.map((rule) => (
                    <option key={rule.id} value={rule.id}>
                      {formatProductLabel(rule.sourceProductId)} →{" "}
                      {rule.outputQtyPerSource} ×{" "}
                      {formatProductLabel(rule.targetProductId)} (v{rule.version})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="exec-source-qty"
                    className="mb-1 block text-xs font-semibold text-[#30241F]">
                    จำนวนต้นทาง
                  </label>
                  <input
                    id="exec-source-qty"
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={execSourceQty}
                    onChange={(e) => {
                      setExecSourceQty(e.target.value);
                      resetConversionRequestId();
                    }}
                    disabled={isPending}
                    className={INPUT_BASE}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="exec-reason"
                    className="mb-1 block text-xs font-semibold text-[#30241F]">
                    เหตุผล
                  </label>
                  <input
                    id="exec-reason"
                    type="text"
                    required
                    minLength={2}
                    value={execReason}
                    onChange={(e) => {
                      setExecReason(e.target.value);
                      resetConversionRequestId();
                    }}
                    disabled={isPending}
                    placeholder="เช่น แบ่งกล่องขายเป็นชิ้น"
                    className={INPUT_BASE}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isPending || activeConversionRules.length === 0}
                className="inline-flex h-10 cursor-pointer items-center justify-center rounded-[10px] bg-[#28632D] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#1F4F23] disabled:opacity-50">
                {isPending ? "กำลังแปลงสต็อก..." : "แปลงสต็อก"}
              </button>
            </form>
          </div>

          {/* Conversion Rules Table */}
          <div className="overflow-hidden rounded-[14px] border border-[#E5DFD9] bg-white shadow-[0_1px_3px_rgba(48,36,31,0.04)]">
            <div className="border-b border-[#E5DFD9] px-5 py-3.5">
              <h2 className="text-sm font-bold text-[#30241F]">
                กฎการแปลงหน่วยทั้งหมด ({conversionRules.length})
              </h2>
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-label="ตารางกฎการแปลงหน่วย"
              className="overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                <thead className="border-b border-[#E5DFD9] bg-[#F5F1ED]">
                  <tr>
                    <th className="px-4 py-3 text-[13px] font-medium text-[#5F554F]">
                      สินค้าต้นทาง
                    </th>
                    <th className="px-4 py-3 text-[13px] font-medium text-[#5F554F]">
                      สินค้าปลายทาง
                    </th>
                    <th className="px-4 py-3 text-center text-[13px] font-medium text-[#5F554F]">
                      อัตราส่วนที่ได้
                    </th>
                    <th className="px-4 py-3 text-center text-[13px] font-medium text-[#5F554F]">
                      เวอร์ชัน
                    </th>
                    <th className="px-4 py-3 text-center text-[13px] font-medium text-[#5F554F]">
                      สถานะ
                    </th>
                    <th className="px-4 py-3 text-right text-[13px] font-medium text-[#5F554F]">
                      การดำเนินการ
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE5]">
                  {conversionRules.map((rule) => (
                    <tr key={rule.id} className="hover:bg-[#FAF7F4]">
                      <td className="px-4 py-3 text-[#30241F]">
                        {formatProductLabel(rule.sourceProductId)}
                      </td>
                      <td className="px-4 py-3 text-[#30241F]">
                        {formatProductLabel(rule.targetProductId)}
                      </td>
                      <td className="px-4 py-3 text-center font-semibold text-[#30241F] tabular-nums">
                        {rule.outputQtyPerSource}
                      </td>
                      <td className="px-4 py-3 text-center text-[#5F554F] tabular-nums">
                        v{rule.version}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <StatusPill active={rule.active} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleToggleRuleActive(rule)}
                          className="cursor-pointer rounded-[8px] px-2.5 py-1 text-xs font-semibold text-[#793E25] transition-colors hover:bg-[#F0E0D4]/60 disabled:opacity-50">
                          {rule.active ? "ปิดใช้งาน" : "เปิดใช้งาน"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {conversionRules.length === 0 && (
              <p className="px-5 py-8 text-center text-sm text-[#5F554F]">
                ยังไม่มีกฎการแปลงหน่วยสต็อก
              </p>
            )}
          </div>

          {/* Recent Stock Conversions History */}
          <div className="overflow-hidden rounded-[14px] border border-[#E5DFD9] bg-white shadow-[0_1px_3px_rgba(48,36,31,0.04)]">
            <div className="border-b border-[#E5DFD9] px-5 py-3.5">
              <h2 className="text-sm font-bold text-[#30241F]">
                ประวัติการแปลงสต็อกล่าสุด
              </h2>
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-label="ตารางประวัติการแปลงสต็อก"
              className="overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                <thead className="border-b border-[#E5DFD9] bg-[#F5F1ED]">
                  <tr>
                    <th className="px-4 py-3 text-[13px] font-medium text-[#5F554F]">
                      วันที่
                    </th>
                    <th className="px-4 py-3 text-[13px] font-medium text-[#5F554F]">
                      ต้นทาง
                    </th>
                    <th className="px-4 py-3 text-[13px] font-medium text-[#5F554F]">
                      ปลายทาง
                    </th>
                    <th className="px-4 py-3 text-center text-[13px] font-medium text-[#5F554F]">
                      เวอร์ชันกฎ
                    </th>
                    <th className="px-4 py-3 text-[13px] font-medium text-[#5F554F]">
                      เหตุผล
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE5]">
                  {stockConversions.map((conv) => (
                    <tr key={conv.id} className="hover:bg-[#FAF7F4]">
                      <td className="px-4 py-3 whitespace-nowrap text-[#5F554F] tabular-nums">
                        {formatTimestamp(conv.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-semibold text-[#A32F35] tabular-nums">
                          -{conv.sourceQty}
                        </span>{" "}
                        <span className="text-[#30241F]">
                          {formatProductLabel(conv.sourceProductId)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-semibold text-[#28632D] tabular-nums">
                          +{conv.targetQty}
                        </span>{" "}
                        <span className="text-[#30241F]">
                          {formatProductLabel(conv.targetProductId)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center text-[#5F554F] tabular-nums">
                        v{conv.ruleVersion}
                      </td>
                      <td className="px-4 py-3 text-[#30241F]">
                        {conv.reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {stockConversions.length === 0 && (
              <p className="px-5 py-8 text-center text-sm text-[#5F554F]">
                ยังไม่มีประวัติการแปลงสต็อก
              </p>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Product Modal */}
      {formMode !== "closed" && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#30241F]/45 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isPending) {
              setSelectedImage(null);
              setFormMode("closed");
              setModalError(null);
            }
          }}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="product-form-modal-title"
            className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-[16px] border border-[#E5DFD9] bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-start justify-between gap-3">
              <h2
                id="product-form-modal-title"
                className="text-xl font-bold text-[#30241F]">
                {formMode === "create" ? "เพิ่มสินค้า" : "แก้ไขสินค้า"}
              </h2>
              <button
                type="button"
                aria-label="ปิดหน้าต่าง"
                disabled={isPending}
                onClick={() => {
                  setSelectedImage(null);
                  setFormMode("closed");
                  setModalError(null);
                }}
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] text-[#5F554F] hover:bg-[#F5F1ED] hover:text-[#30241F]">
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            {modalError && (
              <div
                role="alert"
                className="mb-4 rounded-[10px] border border-[#A32F35]/25 bg-[#FBE8E8] px-3 py-2 text-xs font-medium text-[#8A262B]">
                {modalError}
              </div>
            )}

            <form onSubmit={handleSubmitProduct} className="space-y-4">
              <div>
                <label
                  htmlFor="product-sku-input"
                  className="mb-1 block text-xs font-semibold text-[#30241F]">
                  SKU
                </label>
                <input
                  id="product-sku-input"
                  type="text"
                  required
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  disabled={isPending}
                  placeholder="e.g. MC-001"
                  className={INPUT_BASE}
                />
              </div>

              <div>
                <label
                  htmlFor="product-name-input"
                  className="mb-1 block text-xs font-semibold text-[#30241F]">
                  ชื่อสินค้า
                </label>
                <input
                  id="product-name-input"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={isPending}
                  placeholder="e.g. Chiffon Cake Pandan"
                  className={INPUT_BASE}
                />
              </div>

              <div>
                <label
                  htmlFor="product-category-input"
                  className="mb-1 block text-xs font-semibold text-[#30241F]">
                  หมวดหมู่
                </label>
                <select
                  id="product-category-input"
                  required
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  disabled={isPending}
                  className={INPUT_BASE}>
                  <option value="" disabled>เลือกหมวดหมู่</option>
                  {productCategoryOptions.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}{item.active ? "" : " (ปิดใช้งาน)"}
                    </option>
                  ))}
                </select>
                {productCategoryOptions.length === 0 && (
                  <p className="mt-1 text-xs text-[#5F554F]">
                    กรุณาเพิ่มหรือเปิดใช้งานหมวดหมู่ก่อนบันทึกสินค้า
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="product-price-input"
                  className="mb-1 block text-xs font-semibold text-[#30241F]">
                  ราคา (บาท ฿)
                </label>
                <input
                  id="product-price-input"
                  type="text"
                  inputMode="decimal"
                  required
                  value={priceBaht}
                  onChange={(e) => setPriceBaht(e.target.value)}
                  disabled={isPending}
                  placeholder="e.g. 165.00"
                  className={`${INPUT_BASE} tabular-nums`}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="product-unit-input"
                    className="mb-1 block text-xs font-semibold text-[#30241F]">
                    หน่วยนับ
                  </label>
                  <input
                    id="product-unit-input"
                    type="text"
                    value={unitName}
                    onChange={(e) => setUnitName(e.target.value)}
                    disabled={isPending}
                    placeholder="pcs"
                    className={INPUT_BASE}
                  />
                </div>

                <div>
                  <label
                    htmlFor="product-threshold-input"
                    className="mb-1 block text-xs font-semibold text-[#30241F]">
                    จุดแจ้งเตือนสต็อกต่ำ
                  </label>
                  <input
                    id="product-threshold-input"
                    type="number"
                    min={0}
                    step={1}
                    value={lowStockThreshold}
                    onChange={(e) => setLowStockThreshold(e.target.value)}
                    disabled={isPending}
                    className={`${INPUT_BASE} tabular-nums`}
                  />
                </div>
              </div>

              <div>
                <span className="mb-1 block text-xs font-semibold text-[#30241F]">
                  รูปภาพสินค้า (ไม่บังคับ)
                </span>

                <div className="flex items-start gap-3">
                  <div className="flex h-20 w-24 shrink-0 items-center justify-center overflow-hidden rounded-[12px] border border-[#E5DFD9] bg-[#F8F6F3]">
                    {(selectedImage || imageUrl.trim()) ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={selectedImage?.preview ?? imageUrl.trim()}
                        alt="ตัวอย่างรูปสินค้า"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <ImagePlus
                        size={24}
                        aria-hidden="true"
                        className="text-[#71665F]/60"
                      />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        disabled={isPending}
                        onChange={handleImageFileChange}
                        className="peer sr-only"
                        id="product-image-upload"
                      />
                      <label
                        htmlFor="product-image-upload"
                        className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[10px] border border-[#E5DFD9] bg-[#F8F6F3] px-3 py-1.5 text-xs font-medium text-[#30241F] transition-colors hover:border-[#793E25] hover:bg-[#F0E0D4]/60 peer-focus-visible:outline-2 peer-focus-visible:outline-[#793E25] ${
                          isPending
                            ? "pointer-events-none opacity-50"
                            : ""
                        }`}>
                        <ImagePlus size={15} aria-hidden="true" />
                        <span>
                          {selectedImage ? "เปลี่ยนรูปภาพ" : "เลือกรูปภาพ"}
                        </span>
                      </label>

                      {(selectedImage || imageUrl.trim()) && (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => {
                            setSelectedImage(null);
                            setImageUrl("");
                            setImageUploadError(null);
                          }}
                          className="inline-flex min-h-[38px] cursor-pointer items-center gap-1 rounded-[10px] px-2.5 py-1.5 text-xs font-medium text-[#A32F35] hover:bg-[#FBE8E8] disabled:opacity-50">
                          <Trash2 size={14} aria-hidden="true" />
                          <span>ลบรูป</span>
                        </button>
                      )}
                    </div>

                    <input
                      type="text"
                      value={imageUrl}
                      onChange={(e) => {
                        setSelectedImage(null);
                        setImageUrl(e.target.value);
                        setImageUploadError(null);
                      }}
                      disabled={isPending}
                      placeholder="หรือวางลิงก์รูปภาพ (https://...)"
                      className={`${INPUT_BASE} py-1.5 text-xs`}
                    />
                    <p className="text-[11px] text-[#5F554F]">
                      {selectedImage ? selectedImage.file.name + " · จะอัปโหลดเมื่อบันทึกสินค้า" : "รองรับ JPG, PNG, WebP, GIF ขนาดไม่เกิน 2 MB"}
                    </p>
                    {imageUploadError && (
                      <p role="alert" className="text-xs font-medium text-[#A32F35]">
                        {imageUploadError}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="product-variant-input"
                  className="mb-1 block text-xs font-semibold text-[#30241F]">
                  กลุ่มตัวเลือก (ไม่บังคับ)
                </label>
                <input
                  id="product-variant-input"
                  type="text"
                  value={variantGroup}
                  onChange={(e) => setVariantGroup(e.target.value)}
                  disabled={isPending}
                  placeholder="e.g. Pandan Chiffon"
                  className={INPUT_BASE}
                />
              </div>

              {formMode === "create" && (
                <div>
                  <label
                    htmlFor="product-opening-stock-input"
                    className="mb-1 block text-xs font-semibold text-[#30241F]">
                    สต็อกเริ่มต้น
                  </label>
                  <input
                    id="product-opening-stock-input"
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={openingStock}
                    onChange={(e) => setOpeningStock(e.target.value)}
                    disabled={isPending}
                    className={`${INPUT_BASE} tabular-nums`}
                  />
                </div>
              )}

              {valued && formMode === "create" && Number(openingStock) > 0 && (
                <label>มูลค่ารวมสต็อกเริ่มต้น (บาท)
                  <input required type="number" step="0.01" min="0" value={openingValue}
                    onChange={e => setOpeningValue(e.target.value)} className={INPUT_BASE} />
                </label>
              )}
              {formMode === "edit" && (
                <p className="rounded-[10px] bg-[#FAF8F6] px-3 py-2 text-xs text-[#5F554F]">
                  ไม่สามารถแก้ไขจำนวนสต็อกโดยตรงได้ที่นี่ กรุณาใช้ปุ่ม
                  &ldquo;ปรับสต็อก / ประวัติ&rdquo; เพื่อบันทึกการเคลื่อนไหวสต็อก
                </p>
              )}

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    setSelectedImage(null);
                    setFormMode("closed");
                    setModalError(null);
                  }}
                  className={`${CONTROL_BASE} cursor-pointer px-4 font-medium hover:bg-[#F8F6F3]`}>
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex h-10 cursor-pointer items-center justify-center rounded-[10px] bg-[#793E25] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#65321E] disabled:opacity-50">
                  {isPending ? "กำลังบันทึก..." : "บันทึก"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock Adjustment & Movement History Modal */}
      {stockTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#30241F]/45 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setStockTarget(null);
              setStockModalFeedback(null);
            }
          }}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="stock-modal-title"
            className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-[16px] border border-[#E5DFD9] bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2
                  id="stock-modal-title"
                  className="text-xl font-bold text-[#30241F]">
                  ปรับสต็อกและประวัติ
                </h2>
                <p className="mt-0.5 text-sm text-[#5F554F]">
                  {stockTarget.name} ({stockTarget.sku}) · คงเหลือจริง{" "}
                  <strong className="text-[#30241F] tabular-nums">
                    {stockTarget.stockQty} {stockTarget.unitName}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                aria-label="ปิดหน้าต่าง"
                onClick={() => {
                  setStockTarget(null);
                  setStockModalFeedback(null);
                }}
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] text-[#5F554F] hover:bg-[#F5F1ED] hover:text-[#30241F]">
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            {stockModalFeedback && (
              <div
                role={stockModalFeedback.type === "error" ? "alert" : "status"}
                className={`mb-4 rounded-[10px] border px-3 py-2 text-xs font-medium ${
                  stockModalFeedback.type === "success"
                    ? "border-[#28632D]/25 bg-[#E1EDDE] text-[#1F4F23]"
                    : "border-[#A32F35]/25 bg-[#FBE8E8] text-[#8A262B]"
                }`}>
                {stockModalFeedback.text}
              </div>
            )}

            <form
              onSubmit={handleAdjustStock}
              className="mb-5 space-y-3 border-b border-[#E5DFD9] pb-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="stock-delta-input"
                    className="mb-1 block text-xs font-semibold text-[#30241F]">
                    จำนวนปรับ (+/-)
                  </label>
                  <input
                    id="stock-delta-input"
                    type="number"
                    step={1}
                    required
                    value={deltaInput}
                    onChange={(e) => setDeltaInput(e.target.value)}
                    disabled={isPending}
                    placeholder="เช่น 10 หรือ -2"
                    className={`${INPUT_BASE} tabular-nums`}
                  />
                </div>
                {valued && stockTarget.stockQty > 0 && Number(deltaInput) > 0 && <p>ใช้ต้นทุนเฉลี่ยปัจจุบัน</p>}
                {valued && stockTarget.stockQty === 0 && Number(deltaInput) > 0 && (
                  <label>มูลค่ารวมที่ปรับเพิ่ม (บาท)
                    <input required type="number" step="0.01" min="0" value={addedValue}
                      onChange={e => setAddedValue(e.target.value)} className={INPUT_BASE} />
                  </label>
                )}
                <div className="sm:col-span-2">
                  <label
                    htmlFor="stock-reason-input"
                    className="mb-1 block text-xs font-semibold text-[#30241F]">
                    เหตุผล
                  </label>
                  <input
                    id="stock-reason-input"
                    type="text"
                    required
                    minLength={2}
                    value={reasonInput}
                    onChange={(e) => setReasonInput(e.target.value)}
                    disabled={isPending}
                    placeholder="เช่น เติมของตอนเช้า / สินค้าชำรุด"
                    className={INPUT_BASE}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isPending}
                className="inline-flex h-10 cursor-pointer items-center justify-center rounded-[10px] bg-[#28632D] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#1F4F23] disabled:opacity-50">
                {isPending ? "กำลังบันทึก..." : "บันทึกการปรับสต็อก"}
              </button>
            </form>

            <div>
              <h3 className="mb-3 text-sm font-bold text-[#30241F]">
                ความเคลื่อนไหวล่าสุด
              </h3>
              {loadingMovements ? (
                <p className="text-sm text-[#5F554F]">กำลังโหลดประวัติ...</p>
              ) : movements.length === 0 ? (
                <p className="text-sm text-[#5F554F]">
                  ยังไม่มีประวัติการเคลื่อนไหวสต็อก
                </p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {movements.map((mv) => (
                    <li
                      key={mv.id}
                      className="flex items-center justify-between gap-3 rounded-[10px] border border-[#E5DFD9] bg-[#FAF8F6] px-3.5 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[#30241F]">
                          {mv.reason}
                        </p>
                        <p className="text-xs text-[#5F554F]">
                          โดย {mv.actorUsername} ·{" "}
                          {formatTimestamp(mv.createdAt)}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 font-bold tabular-nums ${
                          mv.delta > 0 ? "text-[#28632D]" : "text-[#A32F35]"
                        }`}>
                        {mv.delta > 0 ? `+${mv.delta}` : mv.delta}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
