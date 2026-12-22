"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { AuthUser } from "@/lib/server/session";
import AppTopBar from "./AppTopBar";
import { isCurrentDestination, navigation, type Destination, type Feature } from "./navigation";

interface AppShellProps {
  user: AuthUser;
  storeName: string;
  branchName: string;
  features: readonly Feature[];
  children: React.ReactNode;
}

const managerTabs = ["home", "transactions", "pos", "dashboard", "settings"] as const;
const cashierTabs = ["home", "pos", "transactions"] as const;
const terminalKeys = Array.from({ length: 12 }, (_, index) => index);

function BottomNavigation({ pathname, tabs, navRef }: { pathname: string; tabs: readonly Destination[]; navRef: React.Ref<HTMLElement> }) {
  const hasPos = tabs.includes("pos");

  return (
    <nav ref={navRef} aria-label="เมนูนำทางหลัก" className="bottom-nav no-print relative z-30">
      {hasPos && <span aria-hidden="true" className="bottom-nav-curve" />}
      <ul className="bottom-nav-items relative flex w-full gap-0.5 sm:gap-3">
        {tabs.map((tab) => {
          const item = navigation[tab];
          const active = isCurrentDestination(pathname, item.href);
          const isPos = tab === "pos";
          return (
            <li key={tab} className="relative min-w-0 flex-1">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex flex-col items-center gap-0.5 text-center leading-tight ${isPos ? "bottom-nav-pos-link font-bold text-white" : `bottom-nav-link rounded-2xl px-0.5 transition-colors focus-visible:-outline-offset-2 ${active ? "bg-surface-warm font-semibold text-primary" : "font-medium text-muted hover:bg-surface-warm/60 hover:text-primary active:bg-surface-warm"}`}`}>
                {isPos ? (
                  <span aria-hidden="true" className="bottom-nav-pos-illustration flex shrink-0 items-center justify-center">
                    <span className="pos-terminal">
                      <span className="pos-terminal-slot" />
                      <span className="pos-terminal-screen" />
                      <span className="pos-terminal-keypad">
                        {terminalKeys.map((key) => <span key={key} />)}
                      </span>
                    </span>
                  </span>
                ) : (
                  <span className="bottom-nav-icon flex shrink-0 items-center justify-center">
                    <item.icon strokeWidth={active ? 2.2 : 1.8} aria-hidden="true" />
                  </span>
                )}
                <span>{"shortLabel" in item ? item.shortLabel : item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export default function AppShell({ user, storeName, branchName, features, children }: AppShellProps) {
  const pathname = usePathname();
  const workspace = useRef<HTMLElement>(null);
  const bottomNavigation = useRef<HTMLElement>(null);
  const tabs = (user.role === "MANAGER" ? managerTabs : cashierTabs)
    .filter((tab) => tab === "home" || features.includes(tab));

  useEffect(() => {
    if (workspace.current) workspace.current.scrollTop = 0;
  }, [pathname]);

  useEffect(() => {
    const nav = bottomNavigation.current;
    const main = workspace.current;
    if (!nav || !main) return;

    const updateClearance = () => main.style.setProperty("--bottom-nav-height", `${nav.getBoundingClientRect().height}px`);
    updateClearance();
    const observer = new ResizeObserver(updateClearance);
    observer.observe(nav, { box: "border-box" });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="app-shell grid h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] bg-canvas bg-[url('/bg2.png')] bg-cover bg-center text-ink">
      <AppTopBar user={user} storeName={storeName} branchName={branchName} pathname={pathname} canManageShifts={features.includes("shifts")} />

      <main ref={workspace} data-pos={pathname === "/pos" || undefined} className={`col-start-1 row-start-2 min-h-0 min-w-0 overflow-auto scroll-pb-[var(--bottom-nav-curve-height)] ${pathname !== "/" ? "workspace-under-nav" : ""}`}>
        {children}
      </main>

      <BottomNavigation pathname={pathname} tabs={tabs} navRef={bottomNavigation} />
    </div>
  );
}
