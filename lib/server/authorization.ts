import type { UserRole } from "@/generated/prisma/client";
import { AppError } from "./errors";
import type { AuthUser } from "./session";

export type Permission =
  | "pos:sell"
  | "shifts:manage_own"
  | "shifts:view_all"
  | "shifts:override"
  | "transactions:view_own"
  | "transactions:view_all"
  | "transactions:void"
  | "products:read"
  | "products:manage"
  | "inventory:adjust"
  | "receiving:manage"
  | "ingredients:manage"
  | "recipes:manage"
  | "production:manage"
  | "orders:manage"
  | "orders:cancel"
  | "dashboard:view"
  | "reports:view"
  | "reports:export"
  | "settings:manage"
  | "users:manage"
  | "promotions:manage";

const ROLE_PERMISSIONS: Record<UserRole, ReadonlySet<Permission>> = {
  MANAGER: new Set<Permission>([
    "pos:sell",
    "shifts:manage_own",
    "shifts:view_all",
    "shifts:override",
    "transactions:view_own",
    "transactions:view_all",
    "transactions:void",
    "products:read",
    "products:manage",
    "inventory:adjust",
    "receiving:manage",
    "ingredients:manage",
    "recipes:manage",
    "production:manage",
    "orders:manage",
    "orders:cancel",
    "dashboard:view",
    "reports:view",
    "reports:export",
    "settings:manage",
    "users:manage",
    "promotions:manage",
  ]),
  CASHIER: new Set<Permission>([
    "pos:sell",
    "shifts:manage_own",
    "transactions:view_own",
    "products:read",
    "orders:manage",
  ]),
};

export function hasPermission(
  actor: AuthUser | null | undefined,
  permission: Permission,
): boolean {
  if (!actor || actor.id === "line-simulation-system") {
    return false;
  }
  return ROLE_PERMISSIONS[actor.role]?.has(permission) ?? false;
}

export function assertAuthenticated(
  actor: AuthUser | null | undefined,
): asserts actor is AuthUser {
  if (!actor) {
    throw new AppError("UNAUTHENTICATED", "Authentication is required.");
  }
}

export function assertPermission(
  actor: AuthUser | null | undefined,
  permission: Permission,
): asserts actor is AuthUser {
  assertAuthenticated(actor);
  if (!hasPermission(actor, permission)) {
    throw new AppError(
      "FORBIDDEN",
      "You do not have permission to perform this action.",
    );
  }
}

export function defaultLandingPathForRole(role: UserRole): string {
  return role === "MANAGER" ? "/dashboard" : "/pos";
}
