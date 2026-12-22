"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronDown, LogOut, Maximize2, Minimize2, Search } from "lucide-react";
import type { AuthUser } from "@/lib/server/session";
import { logoutAction } from "@/modules/users/actions";
import BrandMark from "./BrandMark";
import GlobalSearch from "./GlobalSearch";
import NotificationCenter from "./NotificationCenter";
import { appName, isCurrentDestination, navigation } from "./navigation";

const iconControl = "inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-ink transition-colors hover:bg-surface-warm";
const profileControl = "flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-surface-warm aria-[current=page]:bg-surface-warm aria-[current=page]:text-primary";
const thaiClock = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short",
});

export default function AppTopBar({ user, storeName, branchName, pathname, canManageShifts }: {
  user: AuthUser;
  storeName: string;
  branchName: string;
  pathname: string;
  canManageShifts: boolean;
}) {
  const profile = useRef<HTMLDetailsElement>(null);
  const profileTrigger = useRef<HTMLElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [dateTimeLabel, setDateTimeLabel] = useState("");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const roleLabel = user.role === "MANAGER" ? "ผู้จัดการ" : "แคชเชียร์";
  const shifts = navigation.shifts;
  const avatarText = Array.from(user.username.trim()).slice(0, 2).join("").toLocaleUpperCase();
  const branchLabel = branchName || "ยังไม่ได้ตั้งชื่อสาขา";

  useEffect(() => {
    const updateClock = () => setDateTimeLabel(thaiClock.format(new Date()));
    const syncFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    const closeOutsideProfile = (event: PointerEvent) => {
      if (profile.current?.open && event.target instanceof Node && !profile.current.contains(event.target)) {
        profile.current.open = false;
      }
    };
    updateClock();
    syncFullscreen();
    const timer = window.setInterval(updateClock, 30_000);
    document.addEventListener("fullscreenchange", syncFullscreen);
    document.addEventListener("pointerdown", closeOutsideProfile);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("fullscreenchange", syncFullscreen);
      document.removeEventListener("pointerdown", closeOutsideProfile);
    };
  }, []);

  function closeProfile() {
    if (profile.current) profile.current.open = false;
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      // Browser policy can block fullscreen.
    }
  }

  return (
    <header className="liquid-glass no-print relative z-[35] border-b border-border-warm pt-[env(safe-area-inset-top)]">
      <div className="flex min-h-16 min-w-0 items-center justify-between gap-1.5 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:gap-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Link href="/" aria-label={appName} className="grid size-10 shrink-0 place-items-center rounded-xl bg-sidebar">
            <BrandMark size={28} />
          </Link>
          <div className="flex min-w-0 flex-col lg:flex-row lg:items-center lg:gap-5">
            <p className="truncate text-sm font-bold leading-tight sm:text-lg">{appName}</p>
            <div className="min-w-0 lg:border-l lg:border-border-warm lg:pl-5" title={`${storeName} · ${branchLabel}`}>
              <p className="truncate text-xs font-semibold lg:text-sm">{storeName}</p>
              <p className="truncate text-[10px] text-muted lg:text-xs">{branchLabel}</p>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 sm:gap-2">
          <button type="button" aria-label="ค้นหาทั่วระบบ" title="ค้นหาทั่วระบบ" aria-haspopup="dialog" aria-expanded={searchOpen}
            onClick={() => { closeProfile(); setSearchOpen(true); }}
            className={`${iconControl} sm:w-56 sm:justify-start sm:gap-2 sm:rounded-full sm:border sm:border-border-warm sm:bg-canvas sm:px-3 lg:w-72`}>
            <Search size={19} aria-hidden className="shrink-0 text-primary" />
            <span className="hidden truncate text-sm text-muted sm:block">ค้นหาเมนู สินค้า รายการขาย…</span>
          </button>
          <NotificationCenter className={iconControl} />

          <details ref={profile} className="group" onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) closeProfile();
          }} onKeyDown={(event) => {
            if (event.key === "Escape" && profile.current?.open) {
              event.preventDefault();
              closeProfile();
              profileTrigger.current?.focus();
            }
          }}>
            <summary ref={profileTrigger} aria-label="บัญชีผู้ใช้" className="flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center gap-2 rounded-xl px-1 transition-colors hover:bg-surface-warm [&::-webkit-details-marker]:hidden sm:px-2">
              <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-warm text-xs font-bold text-primary">{avatarText}</span>
              <span className="hidden text-left md:block">
                <span className="block max-w-28 truncate text-sm font-semibold">{user.username}</span>
                <span className="block text-xs text-muted">{roleLabel}</span>
              </span>
              <ChevronDown size={15} aria-hidden className="hidden text-muted transition-transform group-open:rotate-180 sm:block" />
            </summary>

            <div className="absolute top-full right-3 z-10 mt-1 max-h-[calc(100dvh-5rem)] w-[min(17rem,calc(100vw-1.5rem))] overflow-auto rounded-xl border border-border-warm bg-surface p-1.5 shadow-lg sm:right-6">
              <div className="border-b border-border-warm px-3 py-2.5">
                <p className="break-all text-sm font-semibold">{user.username}</p>
                <p className="text-xs text-muted">{roleLabel}</p>
                <p className="mt-1 break-words text-xs text-muted">{storeName} · {branchLabel}</p>
              </div>
              <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-muted tabular-nums" aria-label="วันที่และเวลาปัจจุบัน">
                <CalendarDays size={16} aria-hidden className="shrink-0 text-primary" />{dateTimeLabel || "เวลาไทย"}
              </div>
              {canManageShifts && <Link href={shifts.href} onNavigate={closeProfile}
                aria-current={isCurrentDestination(pathname, shifts.href) ? "page" : undefined} className={profileControl}>
                <shifts.icon size={17} aria-hidden className="text-primary" /> จัดการกะ
              </Link>}
              <button type="button" onClick={() => void toggleFullscreen()} className={profileControl}>
                {isFullscreen ? <Minimize2 size={17} aria-hidden /> : <Maximize2 size={17} aria-hidden />}
                {isFullscreen ? "ออกจากเต็มหน้าจอ" : "เต็มหน้าจอ"}
              </button>
              <form action={logoutAction} className="mt-1 border-t border-border-warm pt-1">
                <button type="submit" className={`${profileControl} text-danger`}><LogOut size={17} aria-hidden /> ออกจากระบบ</button>
              </form>
            </div>
          </details>
        </div>
      </div>
      {searchOpen && <GlobalSearch onClose={() => setSearchOpen(false)} />}
    </header>
  );
}
