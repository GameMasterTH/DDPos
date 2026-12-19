"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Clock,
  LayoutDashboard,
  LogOut,
  Package,
  ShoppingCart,
  Receipt,
  Settings,
  Tag,
  Truck,
} from "lucide-react";
import { logoutAction } from "@/modules/users/actions";

interface SidebarProps {
  user: {
    id: string;
    username: string;
    role: "MANAGER" | "CASHIER";
  };
}

export default function Sidebar({ user }: SidebarProps) {
  const pathname = usePathname();

  const allMenuItems = [
    {
      name: "Dashboard",
      href: "/dashboard",
      icon: LayoutDashboard,
      roles: ["MANAGER"] as const,
    },
    {
      name: "Products",
      href: "/products",
      icon: Package,
      roles: ["MANAGER"] as const,
    },
    {
      name: "Receiving",
      href: "/receiving",
      icon: Truck,
      roles: ["MANAGER"] as const,
    },
    {
      name: "POS",
      href: "/pos",
      icon: ShoppingCart,
      roles: ["MANAGER", "CASHIER"] as const,
    },
    {
      name: "Shifts",
      href: "/shifts",
      icon: Clock,
      roles: ["MANAGER", "CASHIER"] as const,
    },
    {
      name: "Transactions",
      href: "/transactions",
      icon: Receipt,
      roles: ["MANAGER", "CASHIER"] as const,
    },
    {
      name: "Reports",
      href: "/reports",
      icon: BarChart3,
      roles: ["MANAGER"] as const,
    },
    {
      name: "Promotions",
      href: "/promotions",
      icon: Tag,
      roles: ["MANAGER"] as const,
    },
    {
      name: "Settings",
      href: "/settings",
      icon: Settings,
      roles: ["MANAGER"] as const,
    },
  ];

  const menuItems = allMenuItems.filter((item) =>
    (item.roles as readonly string[]).includes(user.role),
  );

  return (
    <aside className="w-64 min-h-screen bg-white border-r flex flex-col">
      {/* Logo */}
      <div className="p-6 border-b">
        <h1 className="text-3xl font-bold text-blue-600">Marvelle POS</h1>
      </div>

      {/* Menu */}
      <nav className="flex-1 p-4">
        <ul className="space-y-2">
          {menuItems.map((item) => {
            const Icon = item.icon;
            const isActive = pathname === item.href;

            return (
              <li key={item.name}>
                <Link
                  href={item.href}
                  className={`flex items-center gap-3 rounded-lg p-3 transition-all duration-200 ${
                    isActive
                      ? "bg-blue-500 text-white shadow-md"
                      : "text-gray-700 hover:bg-gray-100 hover:text-black"
                  }`}>
                  <Icon size={20} />
                  <span>{item.name}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Signed-in user + Logout */}
      <div className="p-4 border-t space-y-3">
        <div>
          <p className="font-medium text-sm text-gray-900">{user.username}</p>
          <p className="text-xs text-gray-500 uppercase">{user.role}</p>
        </div>

        <form action={logoutAction}>
          <button
            type="submit"
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 transition cursor-pointer">
            <LogOut size={16} />
            <span>Sign Out</span>
          </button>
        </form>

        <p className="text-xs text-gray-400">Daily Dolly Pos v0.1.0</p>
      </div>
    </aside>
  );
}
