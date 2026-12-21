"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CalendarDays,
  Clock,
  Maximize2,
  Menu,
  Minimize2,
  UserRound,
  X,
} from "lucide-react";
import BrandMark from "./BrandMark";
import Sidebar, { type SidebarUser } from "./Sidebar";

interface AppShellProps {
  user: SidebarUser;
  storeName: string;
  children: React.ReactNode;
}

function formatThaiHeaderDateTime(now: Date): string {
  try {
    return new Intl.DateTimeFormat("th-TH", {
      timeZone: "Asia/Bangkok",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(now);
  } catch {
    return now.toLocaleString("th-TH");
  }
}

const XL_MEDIA_QUERY = "(min-width: 1280px)";

function subscribeXlBreakpoint(onStoreChange: () => void) {
  const mq = window.matchMedia(XL_MEDIA_QUERY);
  mq.addEventListener("change", onStoreChange);
  return () => mq.removeEventListener("change", onStoreChange);
}

function getXlSnapshot() {
  return window.matchMedia(XL_MEDIA_QUERY).matches;
}

function getXlServerSnapshot() {
  return true;
}

export default function AppShell({ user, storeName, children }: AppShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarOverride, setSidebarOverride] = useState<boolean | null>(null);
  const isXlScreen = useSyncExternalStore(
    subscribeXlBreakpoint,
    getXlSnapshot,
    getXlServerSnapshot,
  );
  const sidebarOpen = sidebarOverride ?? isXlScreen;
  const [dateTimeLabel, setDateTimeLabel] = useState<string>("");
  const [isFullscreen, setIsFullscreen] = useState(false);

  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeDrawerButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const prevDrawerOpenRef = useRef(false);

  const roleLabel = user.role === "MANAGER" ? "ผู้จัดการ" : "แคชเชียร์";

  useEffect(() => {
    const updateClock = () => {
      setDateTimeLabel(formatThaiHeaderDateTime(new Date()));
    };
    updateClock();
    const timer = window.setInterval(updateClock, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  useEffect(() => {
    if (drawerOpen) {
      closeDrawerButtonRef.current?.focus();
    } else if (prevDrawerOpenRef.current) {
      menuButtonRef.current?.focus();
    }
    prevDrawerOpenRef.current = drawerOpen;
  }, [drawerOpen]);

  useEffect(() => {
    if (!drawerOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setDrawerOpen(false);
      } else if (event.key === "Tab") {
        const items = Array.from(drawerRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled])',
        ) ?? []).filter(item => item.tabIndex >= 0 && item.getClientRects().length > 0);
        const first = items[0];
        const last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };

    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => { if (desktop.matches) setDrawerOpen(false); };
    desktop.addEventListener("change", closeOnDesktop);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      desktop.removeEventListener("change", closeOnDesktop);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [drawerOpen]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Ignore if fullscreen is blocked by browser policy
    }
  };

  return (
    <div className="flex min-h-dvh bg-[#F8F6F3] text-[#30241F] lg:h-dvh lg:overflow-hidden">
      {/* Full-height Collapsible Left Sidebar (>= 1024px) */}
      <div
        className={`hidden shrink-0 transition-[width] duration-300 ease-in-out lg:block lg:h-full ${
          sidebarOpen ? "w-64" : "w-[76px]"
        }`}>
        <Sidebar
          user={user}
          storeName={storeName}
          compact={!sidebarOpen}
          onToggleCollapse={() => setSidebarOverride(!sidebarOpen)}
        />
      </div>

      {/* Right Column: Compact Top Bar + Main Workspace + Slim Bottom Status Bar */}
      <div inert={drawerOpen} className="flex min-h-dvh min-w-0 flex-1 flex-col bg-[#F8F6F3] bg-[url('/bg.png')] bg-cover bg-center bg-no-repeat lg:h-full lg:min-h-0">
        {/* Compact Liquid Glass Top Utility Bar (no Cashier/Manager mode switch by request) */}
        <header className="liquid-glass sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-3 px-3 sm:px-5 lg:static">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              ref={menuButtonRef}
              type="button"
              aria-label={drawerOpen ? "ปิดเมนูนำทาง" : "เปิดเมนูนำทาง"}
              aria-expanded={drawerOpen}
              aria-controls="mobile-nav-drawer"
              onClick={() => setDrawerOpen((prev) => !prev)}
              className="flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-[#30241F] transition-colors hover:bg-[#F0E0D4]/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#793E25] lg:hidden">
              <Menu size={22} strokeWidth={2} aria-hidden="true" />
            </button>

            {/* Mobile brand identity (since sidebar is hidden < lg) */}
            <div className="flex min-w-0 items-center gap-2 lg:hidden">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#694B3F]">
                <BrandMark size={24} />
              </div>
              <span className="truncate text-lg font-bold tracking-tight text-[#30241F]">
                {storeName}
              </span>
            </div>

            {/* Desktop Thai date/time pill */}
            <div
              aria-label="วันที่และเวลาปัจจุบัน"
              className="hidden items-center gap-2 rounded-[10px] border border-[#E5DFD9] bg-[#F8F6F3] px-3 py-1.5 text-sm font-medium text-[#30241F] tabular-nums lg:flex">
              <CalendarDays
                size={16}
                strokeWidth={2}
                aria-hidden="true"
                className="shrink-0 text-[#793E25]"
              />
              <span className="whitespace-nowrap">
                {dateTimeLabel || "เวลาไทย"}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Real quick link to Shift Management */}
            <Link
              href="/shifts"
              aria-label="จัดการกะ"
              title="จัดการกะ"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border border-[#E5DFD9] bg-white px-3 py-1.5 text-sm font-medium text-[#30241F] transition-colors hover:border-[#CBB9AC] hover:bg-[#F0E0D4]/50">
              <Clock
                size={16}
                strokeWidth={2}
                aria-hidden="true"
                className="shrink-0 text-[#793E25]"
              />
              <span className="hidden sm:inline">จัดการกะ</span>
            </Link>

            {/* Read-only signed-in user badge */}
            <div className="hidden items-center gap-1.5 rounded-[10px] border border-[#E5DFD9] bg-[#F8F6F3] px-3 py-1.5 text-sm text-[#30241F] md:flex">
              <UserRound
                size={16}
                strokeWidth={2}
                aria-hidden="true"
                className="shrink-0 text-[#71665F]"
              />
              <span className="max-w-[130px] truncate font-medium">
                {user.username}
              </span>
              <span className="text-xs text-[#71665F]">· {roleLabel}</span>
            </div>

            {/* Fullscreen toggle button (real browser utility) */}
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "ออกจากเต็มหน้าจอ" : "เต็มหน้าจอ"}
              title={isFullscreen ? "ออกจากเต็มหน้าจอ" : "เต็มหน้าจอ"}
              className="hidden h-10 w-10 cursor-pointer items-center justify-center rounded-[10px] border border-[#E5DFD9] bg-white text-[#30241F] transition-colors hover:border-[#CBB9AC] hover:bg-[#F0E0D4]/50 sm:flex">
              {isFullscreen ? (
                <Minimize2 size={16} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Maximize2 size={16} strokeWidth={2} aria-hidden="true" />
              )}
            </button>
          </div>
        </header>

        {/* Main Workspace */}
        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          {children}
        </main>

        {/* Slim Liquid Glass Bottom Status Bar (desktop, matching reference layout) */}
        <footer className="liquid-glass-bottom hidden h-9 shrink-0 items-center justify-between px-5 text-xs text-[#30241F]/80 lg:flex">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#30241F]">
              <UserRound size={13} strokeWidth={2} aria-hidden="true" />
              {user.username}
            </span>
            <span className="rounded-full bg-[#F0E0D4] px-2 py-0.5 text-[11px] font-semibold text-[#793E25]">
              {roleLabel}
            </span>
          </div>
          <div className="flex items-center gap-4 tabular-nums">
            <span>{storeName} · Asia/Bangkok</span>
            <span>{dateTimeLabel || "เวลาไทย"}</span>
          </div>
        </footer>
      </div>

      {/* Mobile & Tablet Navigation Drawer (< 1024px) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label="ปิดเมนูนำทาง"
            tabIndex={-1}
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-[#30241F]/50 backdrop-blur-[1px]"
          />
          <div
            id="mobile-nav-drawer"
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="เมนูนำทาง"
            className="relative z-10 flex h-full w-[min(288px,85vw)] flex-col bg-[#694B3F] shadow-xl">
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-white/15 px-4 text-[#FFF8F2]">
              <div className="flex min-w-0 items-center gap-2.5">
                <BrandMark size={26} />
                <span className="truncate text-base font-bold">
                  {storeName}
                </span>
              </div>
              <button
                ref={closeDrawerButtonRef}
                type="button"
                aria-label="ปิดเมนูนำทาง"
                onClick={() => setDrawerOpen(false)}
                className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-[10px] text-[#FFF8F2] hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFF8F2]">
                <X size={20} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <Sidebar
                user={user}
                storeName={storeName}
                hideHeader
                onNavigate={() => setDrawerOpen(false)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
