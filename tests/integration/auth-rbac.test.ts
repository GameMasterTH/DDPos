import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import { hashPassword } from "@/lib/server/password";
import {
  authenticateCredentials,
  createDbSession,
  hashSessionToken,
  revokeDbSession,
  validateDbSession,
  type AuthUser,
} from "@/lib/server/session";
import {
  createUser,
  listUsers,
  resetUserPassword,
  setUserActive,
} from "@/modules/users/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error("TEST_DATABASE_URL is required for auth/RBAC integration tests.");
}

describe("Custom Session Auth & RBAC integration", () => {
  let dbHandle: CliDbHandle;
  let managerActor: AuthUser;
  let cashierActor: AuthUser;

  beforeAll(() => {
    dbHandle = createCliDb(TEST_DB_URL);
  });

  afterAll(async () => {
    await dbHandle.close();
  });

  beforeEach(async () => {
    const { prisma } = dbHandle;
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "Ingredient",
        "AuditLog",
        "Payment",
        "SaleDiscount",
        "SaleItem",
        "InventoryMovement",
        "Sale",
        "CashMovement",
        "Shift",
        "Session",
        "StockReceiptItem",
        "StockReceipt",
        "Supplier",
        "StockConversion",
        "ConversionRule",
        "BundleComponent",
        "Promotion",
        "Product",
        "Category",
        "StoreSettings",
        "User"
      RESTART IDENTITY CASCADE
    `);

    const mgrHash = await hashPassword("ManagerPass123!");
    const mgr = await prisma.user.create({
      data: {
        username: "manager1",
        passwordHash: mgrHash,
        role: "MANAGER",
        active: true,
      },
    });
    managerActor = { id: mgr.id, username: mgr.username, role: mgr.role };

    const cshHash = await hashPassword("CashierPass123!");
    const csh = await prisma.user.create({
      data: {
        username: "cashier1",
        passwordHash: cshHash,
        role: "CASHIER",
        active: true,
      },
    });
    cashierActor = { id: csh.id, username: csh.username, role: csh.role };
  });

  it("creates hashed opaque session tokens, validates expiry, and enforces revocation", async () => {
    const { prisma } = dbHandle;

    const authed = await authenticateCredentials(
      prisma,
      "manager1",
      "ManagerPass123!",
    );
    expect(authed?.id).toBe(managerActor.id);

    expect(
      await authenticateCredentials(prisma, "manager1", "WrongPassword!"),
    ).toBeNull();

    const created = await createDbSession(prisma, managerActor.id);
    const dbRow = await prisma.session.findUnique({
      where: { id: created.sessionId },
    });
    expect(dbRow).not.toBeNull();
    // Plaintext token must never be stored in DB
    expect(dbRow?.tokenHash).not.toBe(created.token);
    expect(dbRow?.tokenHash).toBe(hashSessionToken(created.token));

    const valid = await validateDbSession(prisma, created.token);
    expect(valid?.user.username).toBe("manager1");

    // Expired session is rejected
    const afterExpiry = new Date(created.expiresAt.getTime() + 1000);
    expect(await validateDbSession(prisma, created.token, afterExpiry)).toBeNull();

    // Revoked session is rejected
    await revokeDbSession(prisma, created.token);
    expect(await validateDbSession(prisma, created.token)).toBeNull();
  });

  it("rejects anonymous and cashier direct mutations across user/product/stock/void boundaries", async () => {
    const { prisma } = dbHandle;

    await expect(listUsers(prisma, null)).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });

    await expect(
      createUser(prisma, null, {
        username: "anon_created",
        password: "Password123!",
        role: "CASHIER",
      }),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });

    await expect(listUsers(prisma, cashierActor)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    await expect(
      createUser(prisma, cashierActor, {
        username: "escalated",
        password: "Password123!",
        role: "MANAGER",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      setUserActive(prisma, cashierActor, {
        userId: managerActor.id,
        active: false,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      resetUserPassword(prisma, cashierActor, {
        userId: managerActor.id,
        newPassword: "HackedPassword123!",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    for (const perm of [
      "products:manage",
      "inventory:adjust",
      "transactions:void",
      "settings:manage",
    ] as const) {
      expect(() => assertPermission(cashierActor, perm)).toThrow(AppError);
    }
  });

  it("protects the last active manager and revokes sessions on deactivation and password reset", async () => {
    const { prisma } = dbHandle;

    // Cannot deactivate the only active manager
    await expect(
      setUserActive(prisma, managerActor, {
        userId: managerActor.id,
        active: false,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Create a second manager -> DTO omits passwordHash
    const secondManager = await createUser(prisma, managerActor, {
      username: "manager2",
      password: "SecondMgrPass123!",
      role: "MANAGER",
    });
    expect("passwordHash" in secondManager).toBe(false);

    // Duplicate username rejected with CONFLICT
    await expect(
      createUser(prisma, managerActor, {
        username: "manager2",
        password: "AnotherPass123!",
        role: "CASHIER",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Now deactivating first manager succeeds and revokes their active session
    const mgr1Session = await createDbSession(prisma, managerActor.id);
    expect(await validateDbSession(prisma, mgr1Session.token)).not.toBeNull();

    await setUserActive(prisma, secondManager, {
      userId: managerActor.id,
      active: false,
    });

    expect(await validateDbSession(prisma, mgr1Session.token)).toBeNull();
    expect(
      await authenticateCredentials(prisma, "manager1", "ManagerPass123!"),
    ).toBeNull();

    // Password reset revokes cashier's existing session and updates credentials
    const cshSession = await createDbSession(prisma, cashierActor.id);
    expect(await validateDbSession(prisma, cshSession.token)).not.toBeNull();

    await resetUserPassword(prisma, secondManager, {
      userId: cashierActor.id,
      newPassword: "NewCashierPass456!",
    });

    expect(await validateDbSession(prisma, cshSession.token)).toBeNull();
    expect(
      await authenticateCredentials(prisma, "cashier1", "CashierPass123!"),
    ).toBeNull();
    expect(
      await authenticateCredentials(prisma, "cashier1", "NewCashierPass456!"),
    ).not.toBeNull();
  });
});
