import "server-only";
import type { Feature } from "@/components/layout/navigation";
import { hasPermission, type Permission } from "./authorization";
import type { AuthUser } from "./session";

const featurePermissions = {
  pos: "pos:sell",
  shifts: "shifts:manage_own",
  transactions: "transactions:view_own",
  products: "products:manage",
  receiving: "receiving:manage",
  dashboard: "dashboard:view",
  reports: "reports:view",
  promotions: "promotions:manage",
  settings: "settings:manage",
} as const satisfies Record<Feature, Permission>;

export function getAvailableFeatures(user: AuthUser): Feature[] {
  return (Object.keys(featurePermissions) as Feature[]).filter((feature) =>
    hasPermission(user, featurePermissions[feature]),
  );
}
