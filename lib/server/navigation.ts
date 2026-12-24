import "server-only";
import type { Feature } from "@/components/layout/navigation";
import { hasPermission, type Permission } from "./authorization";
import type { AuthUser } from "./session";
import { bakeryEnabled, ordersEnabled, productionEnabled } from "./bakery";

const featurePermissions = {
  pos: "pos:sell",
  shifts: "shifts:manage_own",
  transactions: "transactions:view_own",
  products: "products:manage",
  receiving: "receiving:manage",
  ingredients: "ingredients:manage",
  recipes: "recipes:manage",
  production: "production:manage",
  orders: "orders:manage",
  dashboard: "dashboard:view",
  reports: "reports:view",
  promotions: "promotions:manage",
  settings: "settings:manage",
} as const satisfies Record<Feature, Permission>;

export function getAvailableFeatures(user: AuthUser): Feature[] {
  return (Object.keys(featurePermissions) as Feature[]).filter((feature) =>
    hasPermission(user, featurePermissions[feature]) &&
    (feature !== "production" || productionEnabled()) &&
    (feature !== "orders" || ordersEnabled()) &&
    ((feature !== "ingredients" && feature !== "recipes") || bakeryEnabled()),
  );
}
