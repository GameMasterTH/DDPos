"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  Package,
  ShoppingBag,
} from "lucide-react";
import ProductVisual from "@/components/pos/ProductVisual";
import { DEFAULT_TIMEZONE, formatThb } from "@/lib/currency";
import type {
  DashboardChartPoint,
  DashboardSummaryDTO,
} from "@/modules/sales/queries";

type RangeKey = "today" | "7d" | "30d";

interface DashboardClientProps {
  summary: DashboardSummaryDTO;
  storeName: string;
}

function formatCompactAxis(valueBaht: number): string {
  if (valueBaht >= 1000) {
    const k = valueBaht / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return String(Math.round(valueBaht));
}

function formatShortTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("th-TH", {
      timeZone: DEFAULT_TIMEZONE,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatUnitLabel(unitName?: string): string {
  if (!unitName || unitName === "pcs") return "ชิ้น";
  return unitName;
}

function computeNiceMax(maxBaht: number): number {
  if (maxBaht <= 0) return 1000;
  if (maxBaht <= 500) return Math.ceil(maxBaht / 100) * 100;
  if (maxBaht <= 2000) return Math.ceil(maxBaht / 500) * 500;
  if (maxBaht <= 10000) return Math.ceil(maxBaht / 2000) * 2000;
  return Math.ceil(maxBaht / 5000) * 5000;
}

function computeSalesDeltaBadge(todayMinor: number, yesterdayMinor: number): {
  label: string;
  tone: "positive" | "negative" | "neutral";
} {
  if (yesterdayMinor <= 0) {
    if (todayMinor <= 0) {
      return { label: "เท่ากับเมื่อวาน", tone: "neutral" };
    }
    return { label: "เมื่อวานยังไม่มีรายการ", tone: "neutral" };
  }
  const pct = ((todayMinor - yesterdayMinor) / yesterdayMinor) * 100;
  if (Math.abs(pct) < 0.05) {
    return { label: "เท่ากับเมื่อวาน", tone: "neutral" };
  }
  const sign = pct > 0 ? "▲ +" : "▼ ";
  return {
    label: `${sign}${pct.toFixed(1)}% จากเมื่อวาน`,
    tone: pct > 0 ? "positive" : "negative",
  };
}

function computeOrdersDeltaBadge(todayCount: number, yesterdayCount: number): {
  label: string;
  tone: "positive" | "negative" | "neutral";
} {
  const diff = todayCount - yesterdayCount;
  if (diff === 0) {
    return { label: "เท่ากับเมื่อวาน", tone: "neutral" };
  }
  if (diff > 0) {
    return { label: `▲ +${diff} รายการ`, tone: "positive" };
  }
  return { label: `▼ ${diff} รายการ`, tone: "negative" };
}

function getRankBadgeClass(rank: number): string {
  if (rank === 1) return "bg-[#F4C44E] text-[#5B3D00]";
  if (rank === 2) return "bg-[#D5D0CC] text-[#4A433E]";
  if (rank === 3) return "bg-[#D78B5E] text-white";
  return "bg-[#EFEAE5] text-[#71665F]";
}

export default function DashboardClient({
  summary,
  storeName,
}: DashboardClientProps) {
  const [range, setRange] = useState<RangeKey>("today");
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const salesDelta = useMemo(
    () =>
      computeSalesDeltaBadge(
        summary.todaySalesMinor,
        summary.yesterdaySalesMinor,
      ),
    [summary.todaySalesMinor, summary.yesterdaySalesMinor],
  );

  const ordersDelta = useMemo(
    () =>
      computeOrdersDeltaBadge(
        summary.todaySalesCount,
        summary.yesterdaySalesCount,
      ),
    [summary.todaySalesCount, summary.yesterdaySalesCount],
  );

  const chartSeries: DashboardChartPoint[] = useMemo(() => {
    if (range === "7d") return summary.dailySales7d;
    if (range === "30d") return summary.dailySales30d;
    return summary.hourlySalesToday;
  }, [range, summary.dailySales30d, summary.dailySales7d, summary.hourlySalesToday]);

  const { maxBarMinor, niceMaxBaht, yTicks, hasChartSales, peakKey } = useMemo(() => {
    let maxMinor = 0;
    let bestKey: string | null = null;
    for (const point of chartSeries) {
      if (point.totalMinor > maxMinor) {
        maxMinor = point.totalMinor;
        bestKey = point.key;
      }
    }
    const niceMax = computeNiceMax(maxMinor / 100);
    const step = niceMax / 4;
    const ticks = [niceMax, step * 3, step * 2, step, 0];
    return {
      maxBarMinor: maxMinor,
      niceMaxBaht: niceMax,
      yTicks: ticks,
      hasChartSales: maxMinor > 0,
      peakKey: bestKey,
    };
  }, [chartSeries]);

  const chartTitle =
    range === "today"
      ? "ยอดขายรายชั่วโมง"
      : range === "7d"
        ? "ยอดขายย้อนหลัง 7 วัน"
        : "ยอดขายย้อนหลัง 30 วัน";

  const stockHealthItems = summary.lowStockProducts.slice(0, 3);
  const lowStockListItems = summary.lowStockProducts.slice(0, 3);
  const recentSales = summary.recentSales.slice(0, 4);
  const topProducts = summary.topSellingProductsToday.slice(0, 3);
  const { orders, production } = summary.operations;

  return (
    <div className={`flex flex-col gap-3 p-4 sm:p-5 xl:h-full ${orders || production ? "xl:min-h-[52rem]" : "xl:min-h-[42rem]"}`}>
      {/* Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#30241F] sm:text-2xl">
            ภาพรวมร้าน (Dashboard)
          </h1>
          <p className="mt-0.5 text-xs text-[#71665F] sm:text-sm">
            ภาพรวมการขาย สินค้า และสต็อกของร้าน {storeName} · {summary.dateStr}{" "}
            (Asia/Bangkok)
          </p>
        </div>

        <Link
          href="/reports"
          className="inline-flex min-h-[34px] items-center rounded-full border border-[#E5DFD9] bg-white/90 px-3.5 py-1 text-xs font-medium text-[#793E25] shadow-[0_1px_4px_rgb(48_36_31/5%)] transition-colors hover:border-[#CBB9AC] hover:bg-[#F0E0D4]/60 sm:text-sm">
          รายงานยอดขายสะสม →
        </Link>
      </header>

      {/* Row 1: 4 KPI Cards */}
      <section
        aria-label="ตัวชี้วัดหลักวันนี้"
        className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {/* Card 1: Hero Sales Today */}
        <article className="flex items-center gap-3 rounded-[16px] bg-[#793E25] p-3.5 text-white shadow-[0_4px_16px_rgb(121_62_37/18%)] sm:px-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-white/15">
            <Coins size={20} strokeWidth={1.9} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-white/85">ยอดขายวันนี้</p>
            <p className="truncate text-xl font-bold leading-tight tabular-nums sm:text-2xl">
              {formatThb(summary.todaySalesMinor)}
            </p>
            <span
              className={`mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                salesDelta.tone === "positive"
                  ? "bg-[#E1EDDE]/25 text-[#E8F6E5]"
                  : salesDelta.tone === "negative"
                    ? "bg-[#FBE8E8]/25 text-[#FFE5E5]"
                    : "bg-white/15 text-white/90"
              }`}>
              {salesDelta.label}
            </span>
          </div>
        </article>

        {/* Card 2: Completed Orders */}
        <article className="flex items-center gap-3 rounded-[16px] border border-[#E5DFD9]/80 bg-white/95 p-3.5 shadow-[0_2px_10px_rgb(48_36_31/5%)] sm:px-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[#FFF1DF] text-[#99500F]">
            <ShoppingBag size={20} strokeWidth={1.9} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[#71665F]">บิลขายวันนี้</p>
            <p className="flex items-baseline gap-1 text-[#30241F]">
              <span className="text-xl font-bold leading-tight tabular-nums sm:text-2xl">
                {summary.todaySalesCount}
              </span>
              <span className="text-xs font-medium text-[#71665F]">รายการ</span>
            </p>
            <span
              className={`mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                ordersDelta.tone === "positive"
                  ? "bg-[#E1EDDE] text-[#28632D]"
                  : ordersDelta.tone === "negative"
                    ? "bg-[#FBE8E8] text-[#A32F35]"
                    : "bg-[#EFEAE5] text-[#71665F]"
              }`}>
              {ordersDelta.label}
            </span>
          </div>
        </article>

        {/* Card 3: Active Products */}
        <article className="flex items-center gap-3 rounded-[16px] border border-[#E5DFD9]/80 bg-[#FBF8F3]/95 p-3.5 shadow-[0_2px_10px_rgb(48_36_31/5%)] sm:px-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[#FFF1DF] text-[#793E25]">
            <Package size={20} strokeWidth={1.9} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[#71665F]">สินค้าเปิดขาย</p>
            <p className="flex items-baseline gap-1 text-[#30241F]">
              <span className="text-xl font-bold leading-tight tabular-nums sm:text-2xl">
                {summary.activeProductsCount}
              </span>
              <span className="text-xs font-medium text-[#71665F]">รายการ</span>
            </p>
            <span className="mt-1 inline-flex items-center rounded-full bg-[#FFF1DF] px-2 py-0.5 text-[11px] font-semibold text-[#99500F] tabular-nums">
              ทั้งหมด {summary.totalProductsCount} · ใกล้หมด{" "}
              {summary.lowStockProductsCount}
            </span>
          </div>
        </article>

        {/* Card 4: Voided Orders */}
        <article className="flex items-center gap-3 rounded-[16px] border border-[#A32F35]/15 bg-[#FBF1F1]/95 p-3.5 shadow-[0_2px_10px_rgb(48_36_31/5%)] sm:px-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[#FBE8E8] text-[#A32F35]">
            <AlertTriangle size={20} strokeWidth={1.9} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[#71665F]">คืนเงินวันนี้</p>
            <p className="flex items-baseline gap-1 text-[#30241F]">
              <span className="text-xl font-bold leading-tight tabular-nums sm:text-2xl">
                {summary.todayRefundsCount}
              </span>
              <span className="text-xs font-medium text-[#71665F]">รายการ</span>
            </p>
            <span className="mt-1 inline-flex items-center rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-[#71665F] tabular-nums">
              คืน {formatThb(summary.todayRefundsMinor)} · สุทธิ {formatThb(summary.todayNetMinor)}
            </span>
          </div>
        </article>
      </section>

      {(orders || production) && (
        <section aria-label="ออเดอร์และงานผลิต" className="grid shrink-0 gap-3 sm:grid-cols-2">
          {orders && (
            <article className="rounded-2xl border border-[#E5DFD9] bg-white p-4">
              <Link href="/orders" className="font-semibold text-[#793E25] hover:underline">
                ออเดอร์ที่ยังเปิด
              </Link>
              <dl className="mt-2 grid grid-cols-2 gap-2 text-sm text-[#71665F]">
                <div><dt>ฉบับร่าง</dt><dd className="font-semibold text-[#30241F]">{orders.drafts}</dd></div>
                <div><dt>ยืนยันแล้ว</dt><dd className="font-semibold text-[#30241F]">{orders.confirmed}</dd></div>
                <div><dt>รอจัดจอง (ในกลุ่มยืนยันแล้ว)</dt><dd className="font-semibold text-[#30241F]">{orders.unallocated}</dd></div>
                <div><dt>พร้อมรับ</dt><dd className="font-semibold text-[#30241F]">{orders.ready}</dd></div>
              </dl>
            </article>
          )}
          {production && (
            <article className="rounded-2xl border border-[#E5DFD9] bg-white p-4">
              <Link href="/production" className="font-semibold text-[#793E25] hover:underline">
                งานผลิตที่ยังเปิด
              </Link>
              <dl className="mt-2 grid grid-cols-2 gap-2 text-sm text-[#71665F]">
                <div>
                  <dt>วางแผนแล้ว</dt>
                  <dd className="font-semibold text-[#30241F]">
                    {production.plannedBatches} รอบ · แผน {production.plannedUnits} ชิ้น
                  </dd>
                </div>
                <div>
                  <dt>กำลังผลิต</dt>
                  <dd className="font-semibold text-[#30241F]">
                    {production.activeBatches} รอบ · แผน {production.activePlannedUnits} ชิ้น
                  </dd>
                </div>
              </dl>
            </article>
          )}
        </section>
      )}

      {/* Row 2: Sales Chart + Inventory Health */}
      <section className="grid min-h-0 flex-1 grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        {/* Sales Bar Chart Card */}
        <article className="flex min-h-0 flex-col rounded-[16px] border border-[#E5DFD9]/80 bg-white/95 p-4 shadow-[0_2px_10px_rgb(48_36_31/5%)]">
          <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#30241F] sm:text-lg">
              {chartTitle}
            </h2>

            {/* Segmented Range Control */}
            <div
              role="group"
              aria-label="เลือกช่วงเวลายอดขาย"
              className="inline-flex rounded-full border border-[#E5DFD9] bg-[#F8F6F3] p-0.5">
              {(
                [
                  { id: "today", label: "วันนี้" },
                  { id: "7d", label: "7 วัน" },
                  { id: "30d", label: "30 วัน" },
                ] as const
              ).map((tab) => {
                const active = range === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setRange(tab.id);
                      setHoveredKey(null);
                    }}
                    className={`cursor-pointer rounded-full px-3 py-0.5 text-xs font-semibold transition-colors ${
                      active
                        ? "bg-[#793E25] text-white shadow-sm"
                        : "text-[#71665F] hover:text-[#30241F]"
                    }`}>
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="relative flex min-h-[140px] flex-1 gap-2.5 pt-2">
            {/* Y-axis labels */}
            <div
              aria-hidden="true"
              className="flex shrink-0 flex-col justify-between pb-7 text-right text-[11px] font-medium text-[#71665F] tabular-nums">
              {yTicks.map((tick) => (
                <span key={tick}>{formatCompactAxis(tick)}</span>
              ))}
            </div>

            {/* Plot Area */}
            <div className="relative flex min-w-0 flex-1 flex-col">
              {/* Dashed gridlines */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 bottom-7 flex flex-col justify-between">
                {yTicks.map((tick) => (
                  <div
                    key={tick}
                    className="w-full border-t border-dashed border-[#E5DFD9]"
                  />
                ))}
              </div>

              {/* Bars */}
              <div
                className={`relative z-10 flex flex-1 items-end pb-7 ${
                  range === "30d" ? "gap-1" : "gap-2 sm:gap-3"
                }`}>
                {chartSeries.map((point, index) => {
                  const baht = point.totalMinor / 100;
                  const heightPct =
                    niceMaxBaht > 0
                      ? Math.max(
                          point.totalMinor > 0 ? 4 : 0,
                          Math.min(100, (baht / niceMaxBaht) * 100),
                        )
                      : 0;
                  const isPeak = hasChartSales && point.key === peakKey;
                  const isHovered = hoveredKey === point.key;
                  const showLabel =
                    range !== "30d" ||
                    index === 0 ||
                    index === chartSeries.length - 1 ||
                    index % 5 === 0;

                  return (
                    <div
                      key={point.key}
                      className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end"
                      onMouseEnter={() => setHoveredKey(point.key)}
                      onMouseLeave={() => setHoveredKey(null)}
                      onFocus={() => setHoveredKey(point.key)}
                      onBlur={() => setHoveredKey(null)}>
                      {/* Tooltip */}
                      {isHovered && (
                        <div className="pointer-events-none absolute -top-11 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-[10px] bg-[#30241F] px-2.5 py-1.5 text-center text-[11px] font-semibold text-white shadow-lg">
                          <div className="tabular-nums">
                            {formatThb(point.totalMinor)}
                          </div>
                          <div className="text-[10px] font-normal text-white/75 tabular-nums">
                            {point.label} · {point.ordersCount} รายการ
                          </div>
                        </div>
                      )}

                      <button
                        type="button"
                        aria-label={`${point.label}: ${formatThb(point.totalMinor)} (${point.ordersCount} รายการ)`}
                        style={{ height: `${heightPct}%` }}
                        className={`w-full cursor-default rounded-t-[8px] transition-colors ${
                          point.totalMinor <= 0
                            ? "min-h-[2px] bg-[#EFEAE5]"
                            : isPeak
                              ? "bg-[#793E25]"
                              : isHovered
                                ? "bg-[#C79A73]"
                                : "bg-[#E8CEB6]"
                        }`}
                      />

                      {/* X-axis label */}
                      <span
                        className={`absolute -bottom-6 left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] font-medium tabular-nums sm:text-[11px] ${
                          isPeak ? "font-bold text-[#793E25]" : "text-[#71665F]"
                        } ${showLabel ? "opacity-100" : "opacity-0"}`}>
                        {point.label}
                      </span>
                    </div>
                  );
                })}
              </div>

              {!hasChartSales && (
                <div className="pointer-events-none absolute inset-x-0 top-0 bottom-7 flex items-center justify-center">
                  <span className="rounded-full bg-[#F8F6F3] px-3.5 py-1 text-xs font-medium text-[#71665F]">
                    ยังไม่มีรายการขายในช่วงเวลานี้
                  </span>
                </div>
              )}
            </div>
          </div>

          {maxBarMinor > 0 && (
            <p className="mt-1 shrink-0 text-[11px] text-[#71665F] tabular-nums">
              ยอดสูงสุดในช่วงนี้: <strong className="text-[#793E25]">{formatThb(maxBarMinor)}</strong>
            </p>
          )}
        </article>

        {/* Right Card: Stock Health / Progress */}
        <article className="flex min-h-0 flex-col rounded-[16px] border border-[#E5DFD9]/80 bg-white/95 p-4 shadow-[0_2px_10px_rgb(48_36_31/5%)]">
          <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#30241F] sm:text-lg">
              สถานะสต็อกสินค้า
            </h2>
            <Link
              href="/products"
              className="text-xs font-semibold text-[#793E25] hover:underline sm:text-sm">
              ดูทั้งหมด →
            </Link>
          </div>

          {stockHealthItems.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-[14px] bg-[#E1EDDE]/50 py-6 text-center">
              <CheckCircle2
                size={28}
                className="text-[#28632D]"
                aria-hidden="true"
              />
              <p className="text-xs font-semibold text-[#28632D] sm:text-sm">
                ยังไม่มีสินค้าเปิดขายในระบบ
              </p>
            </div>
          ) : (
            <ul className="min-h-0 flex-1 divide-y divide-[#E5DFD9] overflow-y-auto">
              {stockHealthItems.map((product) => {
                const isOut = product.availableQty <= 0;
                const isLow =
                  product.availableQty > 0 &&
                  product.availableQty <= product.lowStockThreshold;
                const scaleMax = Math.max(product.lowStockThreshold * 2, product.availableQty, 1);
                const pct = Math.max(
                  isOut ? 0 : 8,
                  Math.min(100, (product.availableQty / scaleMax) * 100),
                );
                const unit = formatUnitLabel(product.unitName);

                return (
                  <li
                    key={product.id}
                    className="flex items-center gap-3 py-2 first:pt-0.5 last:pb-0.5">
                    <ProductVisual
                      category={product.category}
                      name={product.name}
                      imageUrl={product.imageUrl}
                      size="thumb"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-bold text-[#30241F]">
                          {product.name}
                        </p>
                        <span
                          className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            isOut
                              ? "bg-[#FBE8E8] text-[#A32F35]"
                              : isLow
                                ? "bg-[#FFF1DF] text-[#99500F]"
                                : "bg-[#E1EDDE] text-[#28632D]"
                          }`}>
                          {isOut ? "ไม่มีพร้อมขาย" : isLow ? "ใกล้หมด" : "พร้อมขาย"}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#71665F] tabular-nums">
                        พร้อมขาย {product.availableQty} {unit} (เกณฑ์ ≤ {product.lowStockThreshold})
                      </p>
                      <p className="text-[11px] text-[#71665F] tabular-nums">
                        คงเหลือจริง {product.stockQty} · จอง {product.reservedQty}
                      </p>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#EFEAE5]">
                        <div
                          style={{ width: `${pct}%` }}
                          className={`h-full rounded-full transition-all ${
                            isOut
                              ? "bg-[#A32F35]"
                              : isLow
                                ? "bg-[#D9822B]"
                                : "bg-[#28632D]"
                          }`}
                        />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </article>
      </section>

      {/* Row 3: Recent Orders + Low Stock Action + Top Selling Today */}
      <section className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
        {/* Recent Orders */}
        <article className="flex min-h-0 flex-col rounded-[16px] border border-[#E5DFD9]/80 bg-white/95 p-4 shadow-[0_2px_10px_rgb(48_36_31/5%)] lg:col-span-5">
          <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#30241F]">บิลขายล่าสุด</h2>
            <Link
              href="/transactions"
              className="text-xs font-semibold text-[#793E25] hover:underline sm:text-sm">
              ดูทั้งหมด →
            </Link>
          </div>

          {recentSales.length === 0 ? (
            <p className="flex flex-1 items-center justify-center text-sm text-[#71665F]">
              ยังไม่มีรายการขายในระบบ
            </p>
          ) : (
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[#E5DFD9] bg-[#F8F6F3] text-left text-[11px] text-[#71665F]">
                    <th className="rounded-l-lg py-1.5 pr-2 pl-2 font-semibold">
                      เลขที่บิล
                    </th>
                    <th className="py-1.5 pr-2 font-semibold">แคชเชียร์</th>
                    <th className="py-1.5 pr-2 text-right font-semibold">ยอดรวม</th>
                    <th className="rounded-r-lg py-1.5 pr-2 text-center font-semibold">
                      สถานะ
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD9]">
                  {recentSales.map((sale) => (
                    <tr key={sale.id} className="hover:bg-[#F8F6F3]/60">
                      <td className="py-1.5 pr-2 pl-2">
                        <div className="font-mono text-xs font-semibold text-[#30241F]">
                          {sale.invoiceNo}
                        </div>
                        <div className="text-[10px] text-[#71665F] tabular-nums">
                          {formatShortTime(sale.createdAt)} น.
                        </div>
                      </td>
                      <td className="py-1.5 pr-2 text-xs text-[#30241F]">
                        {sale.cashierName}
                      </td>
                      <td className="py-1.5 pr-2 text-right text-xs font-bold text-[#793E25] tabular-nums sm:text-sm">
                        {formatThb(sale.totalMinor)}
                      </td>
                      <td className="py-1.5 pr-2 text-center">
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                            sale.status === "COMPLETED"
                              ? "bg-[#E1EDDE] text-[#28632D]"
                              : "bg-[#FBE8E8] text-[#A32F35]"
                          }`}>
                          {sale.status === "COMPLETED" ? "สำเร็จ" : "ยกเลิก"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </article>

        {/* Low Stock Action List */}
        <article className="flex min-h-0 flex-col rounded-[16px] border border-[#E5DFD9]/80 bg-white/95 p-4 shadow-[0_2px_10px_rgb(48_36_31/5%)] lg:col-span-4">
          <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#30241F]">
              สต็อกสินค้า (ใกล้หมด)
            </h2>
            <Link
              href="/receiving"
              className="text-xs font-semibold text-[#793E25] hover:underline sm:text-sm">
              เติมสต็อก →
            </Link>
          </div>

          {lowStockListItems.length === 0 ? (
            <p className="flex flex-1 items-center justify-center text-sm text-[#71665F]">
              ไม่มีสินค้าใกล้หมด
            </p>
          ) : (
            <ul className="min-h-0 flex-1 divide-y divide-[#E5DFD9] overflow-y-auto">
              {lowStockListItems.map((item) => {
                const isOut = item.availableQty <= 0;
                const isLow =
                  item.availableQty > 0 && item.availableQty <= item.lowStockThreshold;
                const unit = formatUnitLabel(item.unitName);

                return (
                  <li
                    key={item.id}
                    className="flex items-center gap-3 py-2 first:pt-0.5 last:pb-0.5">
                    <ProductVisual
                      category={item.category}
                      name={item.name}
                      imageUrl={item.imageUrl}
                      size="thumb"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-[#30241F]">
                        {item.name}
                      </p>
                      <p className="text-[11px] text-[#71665F] tabular-nums">
                        พร้อมขาย {item.availableQty} {unit}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        isOut
                          ? "bg-[#FBE8E8] text-[#A32F35]"
                          : isLow
                            ? "bg-[#FFF1DF] text-[#99500F]"
                            : "bg-[#E1EDDE] text-[#28632D]"
                      }`}>
                      {isOut ? "ไม่มีพร้อมขาย" : isLow ? "ควรสั่งซื้อ" : "ปกติ"}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </article>

        {/* Top Selling Today */}
        <article className="flex min-h-0 flex-col rounded-[16px] border border-[#E5DFD9]/80 bg-white/95 p-4 shadow-[0_2px_10px_rgb(48_36_31/5%)] lg:col-span-3">
          <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#30241F]">
              สินค้าขายดีวันนี้
            </h2>
          </div>

          {topProducts.length === 0 ? (
            <p className="flex flex-1 items-center justify-center text-sm text-[#71665F]">
              ยังไม่มียอดขายวันนี้
            </p>
          ) : (
            <ul className="min-h-0 flex-1 divide-y divide-[#E5DFD9] overflow-y-auto">
              {topProducts.map((product, index) => {
                const rank = index + 1;
                return (
                  <li
                    key={product.productId}
                    className="flex items-center gap-2.5 py-2 first:pt-0.5 last:pb-0.5">
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ${getRankBadgeClass(
                        rank,
                      )}`}>
                      {rank}
                    </span>
                    <ProductVisual
                      category={product.category}
                      name={product.name}
                      imageUrl={product.imageUrl}
                      size="thumb"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-[#30241F]">
                        {product.name}
                      </p>
                      <p className="text-[11px] font-medium text-[#71665F] tabular-nums">
                        {product.qtySold} ชิ้น
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </article>
      </section>
    </div>
  );
}
