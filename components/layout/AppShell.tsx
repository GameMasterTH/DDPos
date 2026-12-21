"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CalendarDays, LogOut, Maximize2, Minimize2, UserRound } from "lucide-react";
import type { AuthUser } from "@/lib/server/session";
import { logoutAction } from "@/modules/users/actions";
import BrandMark from "./BrandMark";
import { isCurrentDestination, navigation, type Destination, type Feature } from "./navigation";

interface AppShellProps {
  user: AuthUser;
  storeName: string;
  features: readonly Feature[];
  children: React.ReactNode;
}

const managerTabs = ["home", "transactions", "pos", "dashboard", "settings"] as const;
const cashierTabs = ["home", "pos", "transactions"] as const;
const utilityControl = "inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-border-warm bg-surface px-2.5 text-sm font-medium text-ink transition-colors hover:border-primary/40 hover:bg-surface-warm";

const headerClock = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function BottomNavigation({ pathname, tabs }: { pathname: string; tabs: readonly Destination[] }) {
  return (
    <nav aria-label="เมนูนำทางหลัก" className="no-print z-30 border-t border-border-warm bg-canvas px-[max(0.25rem,env(safe-area-inset-left),env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_18px_rgb(48_36_31/6%)]">
      <ul className="mx-auto flex w-full max-w-3xl gap-0.5 py-1.5 sm:gap-3">
        {tabs.map((tab) => {
          const item = navigation[tab];
          const active = isCurrentDestination(pathname, item.href);
          return (
            <li key={tab} className="min-w-0 flex-1">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`group flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-0.5 text-center text-[11px] leading-tight transition-colors focus-visible:-outline-offset-2 sm:text-xs ${active ? "bg-surface-warm font-semibold text-primary" : "font-medium text-muted hover:bg-surface-warm/60 hover:text-primary"}`}>
                <span className={`flex h-7 items-center justify-center rounded-lg px-3 ${tab === "pos" ? "bg-primary text-white group-hover:bg-primary-hover" : ""}`}>
                  <item.icon size={19} strokeWidth={active ? 2.2 : 1.8} aria-hidden="true" />
                </span>
                <span>{"shortLabel" in item ? item.shortLabel : item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export default function AppShell({ user, storeName, features, children }: AppShellProps) {
  const pathname = usePathname();
  const workspace = useRef<HTMLElement>(null);
  const [dateTimeLabel, setDateTimeLabel] = useState("");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const roleLabel = user.role === "MANAGER" ? "ผู้จัดการ" : "แคชเชียร์";
  const shifts = navigation.shifts;
  const shiftsActive = isCurrentDestination(pathname, shifts.href);
  const tabs = (user.role === "MANAGER" ? managerTabs : cashierTabs)
    .filter((tab) => tab === "home" || features.includes(tab));

  useEffect(() => {
    const updateClock = () => setDateTimeLabel(headerClock.format(new Date()));
    updateClock();
    const timer = window.setInterval(updateClock, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const syncFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    syncFullscreen();
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  useEffect(() => {
    if (workspace.current) workspace.current.scrollTop = 0;
  }, [pathname]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Browser policy can block fullscreen.
    }
  };

  return (
    <div className="grid h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] bg-canvas bg-[url('/bg.png')] bg-cover bg-center text-ink">
      <header className="liquid-glass no-print z-30 border-b border-border-warm pt-[env(safe-area-inset-top)]">
        <div className="flex min-h-16 min-w-0 items-center justify-between gap-2 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:gap-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sidebar">
              <BrandMark size={28} />
            </span>
            <div className="min-w-0">
              <p className="truncate text-base font-bold leading-tight sm:text-lg">{storeName}</p>
              <p className="truncate text-xs leading-normal text-muted lg:hidden">{user.username} · {roleLabel}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div aria-label="วันที่และเวลาปัจจุบัน" className="hidden items-center gap-2 px-2 text-sm text-muted tabular-nums md:flex">
              <CalendarDays size={16} aria-hidden="true" className="text-primary" />
              <span>{dateTimeLabel || "เวลาไทย"}</span>
            </div>
            <div className="hidden items-center gap-1.5 rounded-xl border border-border-warm bg-canvas px-3 py-2 text-sm lg:flex">
              <UserRound size={16} aria-hidden="true" className="shrink-0 text-muted" />
              <span className="max-w-32 truncate font-medium">{user.username}</span>
              <span className="text-xs text-muted">· {roleLabel}</span>
            </div>
            {features.includes("shifts") && (
              <Link href={shifts.href} aria-current={shiftsActive ? "page" : undefined} aria-label="จัดการกะ" title="จัดการกะ" className={`${utilityControl} aria-[current=page]:border-primary/40 aria-[current=page]:bg-surface-warm`}>
                <shifts.icon size={18} aria-hidden="true" className="text-primary" />
                <span className="hidden sm:inline">จัดการกะ</span>
              </Link>
            )}
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "ออกจากเต็มหน้าจอ" : "เต็มหน้าจอ"}
              title={isFullscreen ? "ออกจากเต็มหน้าจอ" : "เต็มหน้าจอ"}
              className={`${utilityControl} max-sm:hidden`}>
              {isFullscreen ? <Minimize2 size={18} aria-hidden="true" /> : <Maximize2 size={18} aria-hidden="true" />}
            </button>
            <form action={logoutAction}>
              <button type="submit" aria-label="ออกจากระบบ" title="ออกจากระบบ" className={utilityControl}>
                <LogOut size={18} aria-hidden="true" />
              </button>
            </form>
          </div>
        </div>
      </header>

      <main ref={workspace} className="min-h-0 min-w-0 overflow-auto">
        {children}
      </main>

      <BottomNavigation pathname={pathname} tabs={tabs} />
    </div>
  );
}
