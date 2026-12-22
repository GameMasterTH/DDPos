import {
  BarChart3,
  CakeSlice,
  Clock,
  Home,
  LayoutDashboard,
  PackagePlus,
  Receipt,
  Settings,
  ShoppingCart,
  Tag,
} from "lucide-react";

export const appName = "Marvelle POS";

export const navigation = {
  home: { href: "/", label: "หน้าหลัก", icon: Home },
  pos: { href: "/pos", label: "หน้าขาย (POS)", shortLabel: "POS", icon: ShoppingCart },
  shifts: { href: "/shifts", label: "กะแคชเชียร์", icon: Clock },
  transactions: { href: "/transactions", label: "ประวัติการขาย", icon: Receipt },
  products: { href: "/products", label: "รายการสินค้า", icon: CakeSlice },
  receiving: { href: "/receiving", label: "รับสินค้าเข้า", icon: PackagePlus },
  dashboard: { href: "/dashboard", label: "ภาพรวมร้าน", icon: LayoutDashboard },
  reports: { href: "/reports", label: "ยอดขายสะสม", icon: BarChart3 },
  promotions: { href: "/promotions", label: "จัดการโปรโมชั่น", icon: Tag },
  settings: { href: "/settings", label: "ตั้งค่าร้าน", icon: Settings },
} as const;

export type Destination = keyof typeof navigation;
export type Feature = Exclude<Destination, "home">;

export function isCurrentDestination(pathname: string, href: string): boolean {
  return pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
}
