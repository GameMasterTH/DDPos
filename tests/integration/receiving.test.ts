import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/server/password";
import type { AuthUser } from "@/lib/server/session";
import { createProduct, setProductActive } from "@/modules/products/service";
import { checkoutSale } from "@/modules/sales/service";
import {
  cancelStockReceipt,
  createStockReceiptDraft,
  createSupplier,
  listLowStockReorderProducts,
  listStockReceipts,
  listSuppliers,
  postStockReceipt,
  setSupplierActive,
} from "@/modules/suppliers/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error(
    "TEST_DATABASE_URL is required for receiving integration tests.",
  );
}

describe("Suppliers & Stock Receiving integration", () => {
  let dbHandle: CliDbHandle;
  let cakeCategoryId: string;
  let tartCategoryId: string;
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

    cakeCategoryId = await createCategoryFixture(prisma, "Cake");
    tartCategoryId = await createCategoryFixture(prisma, "Tart");

    await prisma.storeSettings.create({
      data: {
        id: "default",
        storeName: "Marvelle Cake",
        address: "Bangkok, Thailand",
        contact: "02-000-0000",
        currency: "THB",
        timezone: "Asia/Bangkok",
        receiptFooter: "Thank you for shopping at Marvelle Cake",
      },
    });

    const mgr = await prisma.user.create({
      data: {
        username: "manager1",
        passwordHash: await hashPassword("ManagerPass123!"),
        role: "MANAGER",
        active: true,
      },
    });
    managerActor = { id: mgr.id, username: mgr.username, role: mgr.role };

    const csh = await prisma.user.create({
      data: {
        username: "cashier1",
        passwordHash: await hashPassword("CashierPass123!"),
        role: "CASHIER",
        active: true,
      },
    });
    cashierActor = { id: csh.id, username: csh.username, role: csh.role };

    await prisma.shift.create({
      data: {
        cashierId: csh.id,
        cashierNameSnapshot: csh.username,
        status: "OPEN",
        openRequestId: `receiving-open-${csh.id}`,
        openingCashMinor: 100000,
      },
    });
  });

  it("supports supplier CRUD, rejects duplicate names with CONFLICT, and toggles active status", async () => {
    const { prisma } = dbHandle;

    const created = await createSupplier(prisma, managerActor, {
      name: "Bangkok Flour Co.",
      contactName: "Somchai",
      phone: "02-111-2222",
      note: "Weekly dry goods",
    });
    expect(created.name).toBe("Bangkok Flour Co.");
    expect(created.active).toBe(true);

    // Duplicate supplier name rejected
    await expect(
      createSupplier(prisma, managerActor, {
        name: "Bangkok Flour Co.",
        contactName: "Duplicate",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // List includes created supplier
    const initialList = await listSuppliers(prisma, managerActor);
    expect(initialList).toHaveLength(1);
    expect(initialList[0]?.id).toBe(created.id);

    // Deactivate
    const deactivated = await setSupplierActive(prisma, managerActor, {
      id: created.id,
      active: false,
    });
    expect(deactivated.active).toBe(false);

    // Reactivate
    const reactivated = await setSupplierActive(prisma, managerActor, {
      id: created.id,
      active: true,
    });
    expect(reactivated.active).toBe(true);
  });

  it("forbids CASHIER from supplier and receiving mutations and queries", async () => {
    const { prisma } = dbHandle;

    const supplier = await createSupplier(prisma, managerActor, {
      name: "Dairy Direct",
    });
    const product = await createProduct(prisma, managerActor, {
      sku: "MC-RCV-RBAC",
      name: "Butter Cake",
      categoryId: cakeCategoryId,
      priceMinor: 18000,
      openingStock: 5,
    });
    const draft = await createStockReceiptDraft(prisma, managerActor, {
      requestId: "req-rcv-rbac-draft",
      receiptNo: "RCV-RBAC-001",
      supplierId: supplier.id,
      items: [{ productId: product.id, qty: 4 }],
    });

    await expect(listSuppliers(prisma, cashierActor)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      createSupplier(prisma, cashierActor, { name: "Unauthorized Supplier" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      setSupplierActive(prisma, cashierActor, {
        id: supplier.id,
        active: false,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      listStockReceipts(prisma, cashierActor),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      listLowStockReorderProducts(prisma, cashierActor),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      createStockReceiptDraft(prisma, cashierActor, {
        requestId: "req-rcv-cashier-draft",
        receiptNo: "RCV-CSH-001",
        items: [{ productId: product.id, qty: 2 }],
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      postStockReceipt(prisma, cashierActor, draft.id),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      cancelStockReceipt(prisma, cashierActor, draft.id),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("creates DRAFT without altering stock, replays idempotently, and rejects duplicate receiptNo with new requestId", async () => {
    const { prisma } = dbHandle;

    const supplier = await createSupplier(prisma, managerActor, {
      name: "Sweet Sugar Ltd.",
    });
    const product = await createProduct(prisma, managerActor, {
      sku: "MC-RCV-DRAFT",
      name: "Pandan Chiffon",
      categoryId: cakeCategoryId,
      priceMinor: 16500,
      openingStock: 4,
    });

    const payload = {
      requestId: "req-rcv-draft-001",
      receiptNo: "RCV-2026-0001",
      supplierId: supplier.id,
      note: "Morning delivery",
      items: [{ productId: product.id, qty: 10, unitCostMinor: 9000 }],
    };

    const draft = await createStockReceiptDraft(prisma, managerActor, payload);
    expect(draft.status).toBe("DRAFT");

    // Stock MUST remain unchanged while DRAFT
    const afterDraft = await prisma.product.findUniqueOrThrow({
      where: { id: product.id },
    });
    expect(afterDraft.stockQty).toBe(4);

    // Idempotent replay with same requestId & receiptNo returns same draft without duplicating
    const replayed = await createStockReceiptDraft(
      prisma,
      managerActor,
      payload,
    );
    expect(replayed.id).toBe(draft.id);
    await expect(createStockReceiptDraft(prisma, managerActor, {
      ...payload, items: [{ productId: product.id, qty: 10, totalCostMinor: 90_001 }],
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await prisma.stockReceipt.count()).toBe(1);

    // Duplicate receiptNo with a different requestId throws CONFLICT
    await expect(
      createStockReceiptDraft(prisma, managerActor, {
        ...payload,
        requestId: "req-rcv-draft-002",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await prisma.stockReceipt.count()).toBe(1);
  });

  it("posts atomically, reconciles InventoryMovement ledger, writes AuditLog, and never changes selling price or historical SaleItem", async () => {
    const { prisma } = dbHandle;

    const supplier = await createSupplier(prisma, managerActor, {
      name: "Premium Cocoa Co.",
    });
    const product = await createProduct(prisma, managerActor, {
      sku: "MC-RCV-POST",
      name: "Dark Chocolate Cake",
      categoryId: cakeCategoryId,
      priceMinor: 22000,
      openingStock: 5,
    });

    // Historical sale before receiving
    const sale = await checkoutSale(prisma, cashierActor, {
      requestId: "req-rcv-hist-sale-001",
      items: [{ productId: product.id, qty: 2, expectedPriceMinor: 22000 }],
      cashReceivedMinor: 50000,
    });
    // Stock is now 5 - 2 = 3

    const draft = await createStockReceiptDraft(prisma, managerActor, {
      requestId: "req-rcv-post-001",
      receiptNo: "RCV-2026-0002",
      supplierId: supplier.id,
      note: "Restock batch",
      items: [{ productId: product.id, qty: 8, unitCostMinor: 11500 }],
    });

    const posted = await postStockReceipt(prisma, managerActor, draft.id);
    expect(posted.status).toBe("RECEIVED");

    // Stock incremented: 3 + 8 = 11; selling price unchanged
    const updatedProduct = await prisma.product.findUniqueOrThrow({
      where: { id: product.id },
    });
    expect(updatedProduct.stockQty).toBe(11);
    expect(updatedProduct.priceMinor).toBe(22000);

    // InventoryMovement ledger reconciles exactly: 5 - 2 + 8 = 11
    const movements = await prisma.inventoryMovement.findMany({
      where: { productId: product.id },
    });
    expect(movements.reduce((sum, m) => sum + m.delta, 0)).toBe(
      updatedProduct.stockQty,
    );

    // AuditLog recorded for the posted receipt
    const auditLogs = await prisma.auditLog.findMany({
      where: {
        entityId: draft.id,
        actorId: managerActor.id,
      },
    });
    expect(auditLogs.length).toBeGreaterThanOrEqual(1);

    // Historical SaleItem.unitPriceMinor is untouched
    const saleItems = await prisma.saleItem.findMany({
      where: { saleId: sale.saleId },
    });
    expect(saleItems).toHaveLength(1);
    expect(saleItems[0]?.unitPriceMinor).toBe(22000);
  });

  it("allows only one winner on double-post and concurrent post via two DB connections", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-RCV-RACE",
      name: "Vanilla Swiss Roll",
      categoryId: cakeCategoryId,
      priceMinor: 15000,
      openingStock: 2,
    });

    const draft = await createStockReceiptDraft(prisma, managerActor, {
      requestId: "req-rcv-race-001",
      receiptNo: "RCV-2026-RACE",
      items: [{ productId: product.id, qty: 6, unitCostMinor: 7500 }],
    });

    const connA = createCliDb(TEST_DB_URL);
    const connB = createCliDb(TEST_DB_URL);
    try {
      const [resA, resB] = await Promise.allSettled([
        postStockReceipt(connA.prisma, managerActor, draft.id),
        postStockReceipt(connB.prisma, managerActor, draft.id),
      ]);

      const fulfilled = [resA, resB].filter((r) => r.status === "fulfilled");
      const rejected = [resA, resB].filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      if (rejected[0]?.status === "rejected") {
        expect(rejected[0].reason).toMatchObject({ code: "CONFLICT" });
      }
    } finally {
      await Promise.all([connA.close(), connB.close()]);
    }

    // Sequential double-post also fails with CONFLICT
    await expect(
      postStockReceipt(prisma, managerActor, draft.id),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Stock incremented strictly once: 2 + 6 = 8
    const finalProduct = await prisma.product.findUniqueOrThrow({
      where: { id: product.id },
    });
    expect(finalProduct.stockQty).toBe(8);

    const movements = await prisma.inventoryMovement.findMany({
      where: { productId: product.id },
    });
    expect(movements.reduce((sum, m) => sum + m.delta, 0)).toBe(8);
  });

  it("cancels DRAFT cleanly without altering stock and rejects cancelling a RECEIVED receipt", async () => {
    const { prisma } = dbHandle;

    const product = await createProduct(prisma, managerActor, {
      sku: "MC-RCV-CANCEL",
      name: "Lemon Tart",
      categoryId: tartCategoryId,
      priceMinor: 12000,
      openingStock: 3,
    });

    const draftToCancel = await createStockReceiptDraft(prisma, managerActor, {
      requestId: "req-rcv-cancel-001",
      receiptNo: "RCV-2026-CXL1",
      items: [{ productId: product.id, qty: 10 }],
    });

    const cancelled = await cancelStockReceipt(
      prisma,
      managerActor,
      draftToCancel.id,
    );
    expect(cancelled.status).toBe("CANCELLED");

    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: product.id } }))
        .stockQty,
    ).toBe(3);

    const draftToPost = await createStockReceiptDraft(prisma, managerActor, {
      requestId: "req-rcv-cancel-002",
      receiptNo: "RCV-2026-CXL2",
      items: [{ productId: product.id, qty: 5 }],
    });
    await postStockReceipt(prisma, managerActor, draftToPost.id);

    // RECEIVED receipt is immutable -> cannot be cancelled
    await expect(
      cancelStockReceipt(prisma, managerActor, draftToPost.id),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    expect(
      (await prisma.product.findUniqueOrThrow({ where: { id: product.id } }))
        .stockQty,
    ).toBe(8);
  });

  it("returns only active products with stockQty <= 5 from listLowStockReorderProducts", async () => {
    const { prisma } = dbHandle;

    const zeroStockActive = await createProduct(prisma, managerActor, {
      sku: "MC-LOW-0",
      name: "Zero Stock Active",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 0,
    });
    const boundaryActive = await createProduct(prisma, managerActor, {
      sku: "MC-LOW-5",
      name: "Boundary Stock Active",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 5,
    });
    await createProduct(prisma, managerActor, {
      sku: "MC-OK-6",
      name: "Healthy Stock Active",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 6,
    });
    const lowInactive = await createProduct(prisma, managerActor, {
      sku: "MC-LOW-INACT",
      name: "Low Stock Inactive",
      categoryId: cakeCategoryId,
      priceMinor: 10000,
      openingStock: 2,
    });
    await setProductActive(prisma, managerActor, {
      id: lowInactive.id,
      active: false,
    });

    // Filtering virtual rows after LIMIT would hide physical reorder candidates.
    await prisma.product.createMany({
      data: Array.from({ length: 101 }, (_, i) => ({
        sku: "SET-" + i, name: "Bundle " + i, categoryId: cakeCategoryId, priceMinor: 5000, isBundle: true,
      })),
    });
    const reorderList = await listLowStockReorderProducts(prisma, managerActor);
    const ids = reorderList.map((p) => p.id);

    expect(ids).toHaveLength(2);
    expect(ids).toContain(zeroStockActive.id);
    expect(ids).toContain(boundaryActive.id);
    expect(ids).not.toContain(lowInactive.id);
  });
});
