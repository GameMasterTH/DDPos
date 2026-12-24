import { describe, expect, it } from "vitest";
import {
  assertAuthenticated,
  assertPermission,
  defaultLandingPathForRole,
  hasPermission,
  type Permission,
} from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import { LoginRateLimiter } from "@/lib/server/rate-limit";
import type { AuthUser } from "@/lib/server/session";

describe("LoginRateLimiter", () => {
  it("blocks after max failures and recovers after window or reset", () => {
    const limiter = new LoginRateLimiter(3, 60_000);
    const key = "127.0.0.1:manager";
    const t0 = 1_000_000;

    expect(limiter.check(key, t0).allowed).toBe(true);
    limiter.recordFailure(key, t0);
    limiter.recordFailure(key, t0 + 1_000);
    expect(limiter.check(key, t0 + 2_000).allowed).toBe(true);

    limiter.recordFailure(key, t0 + 3_000);
    const blocked = limiter.check(key, t0 + 4_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    // After window passes, allowed again
    expect(limiter.check(key, t0 + 60_001).allowed).toBe(true);

    // Explicit reset clears block immediately
    limiter.recordFailure(key, t0 + 70_000);
    limiter.recordFailure(key, t0 + 70_000);
    limiter.recordFailure(key, t0 + 70_000);
    expect(limiter.check(key, t0 + 70_500).allowed).toBe(false);
    limiter.reset(key);
    expect(limiter.check(key, t0 + 70_500).allowed).toBe(true);
  });
});

describe("RBAC authorization matrix", () => {
  const manager: AuthUser = { id: "u-mgr", username: "mgr", role: "MANAGER" };
  const cashier: AuthUser = { id: "u-csh", username: "csh", role: "CASHIER" };

  it("rejects anonymous actors with UNAUTHENTICATED", () => {
    expect(() => assertAuthenticated(null)).toThrow(AppError);
    try {
      assertPermission(undefined, "pos:sell");
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe("UNAUTHENTICATED");
    }
  });

  it("restricts CASHIER from manager-only mutations (prices, stock, roles, void, settings)", () => {
    const forbiddenForCashier: Permission[] = [
      "products:manage",
      "inventory:adjust",
      "ingredients:manage",
      "recipes:manage",
      "production:manage",
      "orders:cancel",
      "users:manage",
      "transactions:void",
      "transactions:view_all",
      "settings:manage",
      "dashboard:view",
    ];

    for (const perm of forbiddenForCashier) {
      expect(hasPermission(cashier, perm)).toBe(false);
      expect(() => assertPermission(cashier, perm)).toThrow(AppError);
      try {
        assertPermission(cashier, perm);
      } catch (err) {
        expect((err as AppError).code).toBe("FORBIDDEN");
      }
      expect(hasPermission(manager, perm)).toBe(true);
    }

    expect(hasPermission(cashier, "pos:sell")).toBe(true);
    expect(hasPermission(cashier, "transactions:view_own")).toBe(true);
    expect(hasPermission(cashier, "products:read")).toBe(true);
    expect(hasPermission(cashier, "orders:manage")).toBe(true);
    expect(hasPermission(manager, "orders:manage")).toBe(true);
  });

  it("returns role-appropriate default landing routes", () => {
    expect(defaultLandingPathForRole("MANAGER")).toBe("/dashboard");
    expect(defaultLandingPathForRole("CASHIER")).toBe("/pos");
  });
});
