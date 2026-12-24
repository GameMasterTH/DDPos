import "dotenv/config";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "@/lib/server/session";
import { cancelOrder, confirmOrder, createOrder } from "@/modules/orders/service";
import { createProduct, listActiveProductsForPos, listProducts, lookupActiveProductBySku } from "@/modules/products/service";
import { setBundleComponents } from "@/modules/promotions/service";
import { getDashboardSummary } from "@/modules/sales/queries";
import { listLowStockReorderProducts } from "@/modules/suppliers/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const testDbUrl = process.env.TEST_DATABASE_URL;
if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") {
  throw new Error("Availability integration tests require isolated ddpos_test.");
}

describe("Reservation availability reads", () => {
  let connection: CliDbHandle;
  let manager: AuthUser;
  let cashier: AuthUser;
  let categoryId: string;

  beforeAll(async () => {
    connection = createCliDb(testDbUrl);
    const { rows: [identity] } = await connection.pool.query<{ name: string }>("SELECT current_database() AS name");
    expect(identity.name).toBe("ddpos_test");
    const seed = randomUUID();
    const select = { id: true, username: true, role: true } as const;
    manager = await connection.prisma.user.create({
      data: { username: "availability-manager-" + seed, passwordHash: "unused", role: "MANAGER" },
      select,
    });
    cashier = await connection.prisma.user.create({
      data: { username: "availability-cashier-" + seed, passwordHash: "unused", role: "CASHIER" },
      select,
    });
    categoryId = await createCategoryFixture(connection.prisma, seed);
  });

  afterAll(async () => connection?.close());

  it("counts active physical holds in POS, lookup, inventory and alerts without requiring the order flags", async () => {
    const { prisma } = connection;
    const id = randomUUID().slice(0, 12);
    const brownie = await createProduct(prisma, manager, {
      sku: "BR-" + id, name: "Reserved Brownie", categoryId,
      openingStock: 30, openingValueMinor: 600, priceMinor: 1000, lowStockThreshold: 18,
    });
    const cookie = await createProduct(prisma, manager, {
      sku: "CO-" + id, name: "Reserved Cookie", categoryId,
      openingStock: 15, openingValueMinor: 500, priceMinor: 850, lowStockThreshold: 5,
    });
    const bundle = await createProduct(prisma, manager, {
      sku: "BX-" + id, name: "Reserved Box", categoryId,
      openingStock: 0, priceMinor: 2450,
    });
    await setBundleComponents(prisma, manager, {
      bundleProductId: bundle.id,
      components: [{ componentProductId: brownie.id, qty: 2 }, { componentProductId: cookie.id, qty: 1 }],
    });
    async function confirm(items: { productId: string; qty: number }[]) {
      const draft = await createOrder(prisma, cashier, {
        requestId: randomUUID(), pickupAt: new Date(Date.now() + 86400000).toISOString(), items,
      });
      return confirmOrder(prisma, cashier, {
        orderId: draft.orderId, revision: draft.revision, requestId: randomUUID(),
      });
    }
    async function cancel(order: {orderId: string; revision: number}) {
      return cancelOrder(prisma, manager, {
        orderId: order.orderId, revision: order.revision, requestId: randomUUID(),
      });
    }

    const baseline = (await getDashboardSummary(prisma, manager)).lowStockProductsCount;
    const first = await confirm([{ productId: brownie.id, qty: 4 }, { productId: bundle.id, qty: 4 }]);
    vi.stubEnv("BAKERY_ORDERS_ENABLED", "false");
    vi.stubEnv("BAKERY_RESERVATIONS_ENABLED", "false");
    try {
      const listed = await listActiveProductsForPos(prisma, cashier);
      expect(listed.find(p => p.id === brownie.id)).toMatchObject({
        stockQty: 18, onHandQty: 30, reservedQty: 12, availableQty: 18,
      });
      expect(listed.find(p => p.id === bundle.id)).toMatchObject({
        stockQty: 9, onHandQty: 0, reservedQty: 0, availableQty: 9,
        stockParts: expect.arrayContaining([
          { productId: brownie.id, qty: 2, available: 18 },
          { productId: cookie.id, qty: 1, available: 11 },
        ]),
      });
      await expect(lookupActiveProductBySku(prisma, cashier, { sku: bundle.sku }))
        .resolves.toMatchObject({ stockQty: 9, availableQty: 9 });
      const catalog = await listProducts(prisma, manager, { search: brownie.sku });
      expect(catalog.items).toMatchObject([{ stockQty: 30, reservedQty: 12, availableQty: 18 }]);
      const reorder = await listLowStockReorderProducts(prisma, manager);
      expect(reorder).toContainEqual(expect.objectContaining({
        id: brownie.id, stockQty: 30, reservedQty: 12, availableQty: 18,
      }));
      expect(reorder.some(p => p.id === bundle.id)).toBe(false);
      expect((await getDashboardSummary(prisma, manager)).lowStockProductsCount).toBe(baseline + 1);

      const second = await confirm([{ productId: brownie.id, qty: 18 }]);
      await expect(lookupActiveProductBySku(prisma, cashier, { sku: brownie.sku }))
        .rejects.toMatchObject({ code: "OUT_OF_STOCK" });
      await expect(lookupActiveProductBySku(prisma, cashier, { sku: bundle.sku }))
        .rejects.toMatchObject({ code: "OUT_OF_STOCK" });
      await cancel(second);
      await cancel(first);
      await expect(lookupActiveProductBySku(prisma, cashier, { sku: brownie.sku }))
        .resolves.toMatchObject({ stockQty: 30, reservedQty: 0, availableQty: 30 });
      expect((await getDashboardSummary(prisma, manager)).lowStockProductsCount).toBe(baseline);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
