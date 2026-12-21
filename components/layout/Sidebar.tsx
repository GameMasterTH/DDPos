"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  BarChart3,
  CakeSlice,
  ChevronRight,
  Clock,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PackagePlus,
  Receipt,
  Settings,
  Tag,
} from "lucide-react";
import { logoutAction } from "@/modules/users/actions";
import BrandMark from "./BrandMark";

export interface SidebarUser {
  id: string;
  username: string;
  role: "MANAGER" | "CASHIER";
}

export interface SidebarProps {
  user: SidebarUser;
  storeName?: string;
  compact?: boolean;
  hideHeader?: boolean;
  onNavigate?: () => void;
  onToggleCollapse?: () => void;
}

type Role = "MANAGER" | "CASHIER";

interface NavChildItem {
  name: string;
  href: string;
  icon: typeof Home;
}

interface NavItem {
  name: string;
  href: string;
  icon: typeof Home;
  roles: readonly Role[];
  children?: readonly NavChildItem[];
}

const ALL_MENU_ITEMS: readonly NavItem[] = [
  {
    name: "หน้าขาย (POS)",
    href: "/pos",
    icon: Home,
    roles: ["MANAGER", "CASHIER"],
  },
  {
    name: "ภาพรวมร้าน",
    href: "/dashboard",
    icon: LayoutDashboard,
    roles: ["MANAGER"],
  },
  {
    name: "สินค้า",
    href: "/products",
    icon: Package,
    roles: ["MANAGER"],
    children: [
      {
        name: "รายการสินค้า",
        href: "/products",
        icon: CakeSlice,
      },
      {
        name: "สต็อกสินค้า",
        href: "/receiving",
        icon: PackagePlus,
      },
    ],
  },
  {
    name: "กะแคชเชียร์",
    href: "/shifts",
    icon: Clock,
    roles: ["MANAGER", "CASHIER"],
  },
  {
    name: "ประวัติการขาย",
    href: "/transactions",
    icon: Receipt,
    roles: ["MANAGER", "CASHIER"],
  },
  {
    name: "ยอดขายสะสม",
    href: "/reports",
    icon: BarChart3,
    roles: ["MANAGER"],
  },
  {
    name: "จัดการโปรโมชั่น",
    href: "/promotions",
    icon: Tag,
    roles: ["MANAGER"],
  },
  {
    name: "ตั้งค่าร้าน",
    href: "/settings",
    icon: Settings,
    roles: ["MANAGER"],
  },
];

export default function Sidebar({
  user,
  storeName = "Marvelle POS",
  compact = false,
  hideHeader = false,
  onNavigate,
  onToggleCollapse,
}: SidebarProps) {
  const pathname = usePathname();
  const roleLabel = user.role === "MANAGER" ? "ผู้จัดการ" : "แคชเชียร์";

  const menuItems = ALL_MENU_ITEMS.filter((item) =>
    item.roles.includes(user.role),
  );

  const isRouteActive = (href: string) =>
    pathname === href || (href !== "/pos" && Boolean(pathname?.startsWith(`${href}/`)));

  const hasActiveChild = (item: NavItem) =>
    Boolean(item.children?.some((child) => isRouteActive(child.href)));

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const item of ALL_MENU_ITEMS) {
      if (item.children && item.children.some((child) => isRouteActive(child.href))) {
        initial[item.name] = true;
      }
    }
    return initial;
  });

  const toggleGroup = (groupName: string) => {
    setOpenGroups((prev) => ({
      ...prev,
      [groupName]: !prev[groupName],
    }));
  };

  return (
    <aside
      aria-label="เมนูหลัก"
      className={`relative flex h-full flex-col overflow-hidden bg-[#694B3F] text-[#FFF8F2] transition-all duration-300 ease-in-out ${
        compact ? "w-[76px]" : "w-full"
      }`}>
      {/* Sidebar background photo */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-cover bg-bottom bg-no-repeat"
        style={{ backgroundImage: "url('/sidebarbg.png')" }}
      />
      {/* Subtle scrim to keep navigation labels legible */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(105,75,63,0.78) 0%, rgba(105,75,63,0.48) 55%, rgba(74,51,43,0.28) 100%)",
        }}
      />

      {/* Brand Header inside Full-Height Sidebar */}
      {!hideHeader &&
        (onToggleCollapse ? (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={compact ? "ขยายเมนูด้านข้าง" : "ย่อเมนูด้านข้าง"}
            title={compact ? "ขยายเมนูด้านข้าง" : "ย่อเมนูด้านข้าง"}
            aria-expanded={!compact}
            className={`group relative z-10 flex h-16 w-full shrink-0 cursor-pointer items-center border-b border-white/12 text-left transition-colors duration-150 hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#FFF8F2] ${
              compact ? "justify-center px-2" : "justify-between gap-2 px-4"
            }`}>
            {!compact && (
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-white/15 transition-colors duration-150 group-hover:bg-white/20">
                  <BrandMark size={26} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[17px] font-bold leading-tight tracking-tight text-[#FFF8F2]">
                    {storeName}
                  </p>
                  <p className="text-[11px] font-medium text-[#FFF8F2]/75 tabular-nums">
                    v0.1.0
                  </p>
                </div>
              </div>
            )}

            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] text-[#FFF8F2] transition-colors duration-150 group-hover:bg-white/10">
              <Menu size={20} strokeWidth={2} aria-hidden="true" />
            </span>
          </button>
        ) : (
          <div
            className={`relative z-10 flex h-16 shrink-0 items-center border-b border-white/12 ${
              compact ? "justify-center px-2" : "justify-between gap-2 px-4"
            }`}>
            {!compact ? (
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-white/15">
                  <BrandMark size={26} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[17px] font-bold leading-tight tracking-tight text-[#FFF8F2]">
                    {storeName}
                  </p>
                  <p className="text-[11px] font-medium text-[#FFF8F2]/75 tabular-nums">
                    v0.1.0
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-white/15">
                <BrandMark size={26} />
              </div>
            )}
          </div>
        ))}

      {/* Navigation */}
      <nav
        aria-label="การนำทางหลัก"
        className={`sidebar-scroll relative z-10 flex-1 overflow-y-auto ${
          compact ? "px-2.5 py-4" : "px-3.5 py-4"
        }`}>
        <ul className="space-y-1.5">
          {menuItems.map((item) => {
            const Icon = item.icon;
            const hasChildren = Boolean(item.children?.length);

            if (hasChildren && item.children) {
              const childActive = hasActiveChild(item);
              const isOpen = openGroups[item.name] ?? childActive;
              const panelId = `sidebar-group-${item.href.replaceAll("/", "-")}`;

              if (compact) {
                return (
                  <li key={item.name}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={childActive ? "page" : undefined}
                      aria-label={item.name}
                      title={`${item.name} (${item.children.map((c) => c.name).join(" / ")})`}
                      className={`flex min-h-[44px] items-center justify-center rounded-[12px] px-0 text-[15px] leading-snug transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFF8F2] ${
                        childActive
                          ? "bg-white font-semibold text-[#793E25] shadow-[0_2px_8px_rgb(48_36_31/12%)]"
                          : "font-medium text-[#FFF8F2]/95 hover:bg-white/12 hover:text-white"
                      }`}>
                      <Icon
                        size={20}
                        strokeWidth={2}
                        aria-hidden="true"
                        className="shrink-0"
                      />
                    </Link>
                  </li>
                );
              }

              return (
                <li key={item.name}>
                  <button
                    type="button"
                    onClick={() => toggleGroup(item.name)}
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    className={`flex min-h-[44px] w-full cursor-pointer items-center gap-3 rounded-[12px] px-3.5 py-2.5 text-left text-[15px] leading-snug transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFF8F2] ${
                      childActive && !isOpen
                        ? "bg-white font-semibold text-[#793E25] shadow-[0_2px_8px_rgb(48_36_31/12%)]"
                        : childActive
                          ? "bg-white/15 font-semibold text-white"
                          : "font-medium text-[#FFF8F2]/95 hover:bg-white/12 hover:text-white"
                    }`}>
                    <Icon
                      size={20}
                      strokeWidth={2}
                      aria-hidden="true"
                      className="shrink-0"
                    />
                    <span className="min-w-0 flex-1 truncate">{item.name}</span>
                    <ChevronRight
                      size={18}
                      strokeWidth={2}
                      aria-hidden="true"
                      className={`shrink-0 transition-transform duration-200 ${
                        isOpen ? "rotate-90" : ""
                      }`}
                    />
                  </button>

                  <div
                    id={panelId}
                    className={`grid transition-[grid-template-rows,opacity] duration-200 ease-in-out ${
                      isOpen
                        ? "grid-rows-[1fr] opacity-100"
                        : "grid-rows-[0fr] opacity-0"
                    }`}>
                    <div className="overflow-hidden">
                      <ul className="ml-4 mt-1.5 space-y-1 border-l border-white/15 pl-2.5">
                        {item.children.map((child) => {
                          const ChildIcon = child.icon;
                          const isChildActive = isRouteActive(child.href);
                          return (
                            <li key={child.href}>
                              <Link
                                href={child.href}
                                onClick={onNavigate}
                                aria-current={isChildActive ? "page" : undefined}
                                tabIndex={isOpen ? undefined : -1}
                                className={`flex min-h-[44px] items-center gap-3 rounded-[12px] px-3 py-2 text-[15px] leading-snug transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFF8F2] ${
                                  isChildActive
                                    ? "bg-white font-semibold text-[#793E25] shadow-[0_2px_8px_rgb(48_36_31/12%)]"
                                    : "font-medium text-[#FFF8F2]/90 hover:bg-white/12 hover:text-white"
                                }`}>
                                <ChildIcon
                                  size={18}
                                  strokeWidth={2}
                                  aria-hidden="true"
                                  className="shrink-0"
                                />
                                <span className="truncate">{child.name}</span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </div>
                </li>
              );
            }

            const isActive = isRouteActive(item.href);

            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={isActive ? "page" : undefined}
                  aria-label={compact ? item.name : undefined}
                  title={compact ? item.name : undefined}
                  className={`flex min-h-[44px] items-center rounded-[12px] text-[15px] leading-snug transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFF8F2] ${
                    compact
                      ? "justify-center px-0"
                      : "gap-3 px-3.5 py-2.5"
                  } ${
                    isActive
                      ? "bg-white font-semibold text-[#793E25] shadow-[0_2px_8px_rgb(48_36_31/12%)]"
                      : "font-medium text-[#FFF8F2]/95 hover:bg-white/12 hover:text-white"
                  }`}>
                  <Icon
                    size={20}
                    strokeWidth={2}
                    aria-hidden="true"
                    className="shrink-0"
                  />
                  {!compact && <span className="truncate">{item.name}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Bottom branded card + Sign out */}
      <div className={`relative z-10 shrink-0 ${compact ? "p-2.5" : "p-3.5"}`}>
        {compact ? (
          <form action={logoutAction} className="flex flex-col items-center gap-2">
            <div
              title={`${user.username} (${roleLabel})`}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-xs font-semibold text-[#FFF8F2]">
              {user.username.slice(0, 2).toUpperCase()}
            </div>
            <button
              type="submit"
              aria-label="ออกจากระบบ"
              title="ออกจากระบบ"
              className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-[12px] border border-white/25 bg-[#4A332B]/70 text-[#FFF8F2] transition-colors hover:bg-[#4A332B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFF8F2]">
              <LogOut size={18} strokeWidth={2} aria-hidden="true" />
            </button>
          </form>
        ) : (
          <div className="space-y-2.5 rounded-[14px] border border-white/15 bg-[#4A332B]/75 p-3 shadow-sm backdrop-blur-[2px]">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/15 text-[11px] font-bold text-[#FFF8F2]">
                  {user.username.slice(0, 2).toUpperCase()}
                </div>
                <span className="truncate font-semibold text-[#FFF8F2]">
                  {user.username}
                </span>
              </div>
              <span className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-medium text-[#FFF8F2]">
                {roleLabel}
              </span>
            </div>

            <form action={logoutAction}>
              <button
                type="submit"
                className="flex min-h-[38px] w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-white/25 bg-white/10 px-3 py-1.5 text-sm font-medium text-[#FFF8F2] transition-colors duration-150 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFF8F2]">
                <LogOut size={15} strokeWidth={2} aria-hidden="true" />
                <span>ออกจากระบบ</span>
              </button>
            </form>
          </div>
        )}
      </div>
    </aside>
  );
}
