import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createCliDb } from "../../prisma/cli-db";
import { createProduct } from "@/modules/products/service";
import { activateValuation } from "@/modules/costing/activation";
import { adjustStock } from "@/modules/inventory/service";
import { createCategoryFixture } from "./fixtures";

const db = createCliDb(process.env.TEST_DATABASE_URL!);
const { prisma } = db;
const auditSql = readFileSync("scripts/check-production-balances.sql", "utf8");
async function checkBalances() {
  const results = await db.pool.query(auditSql);
  return [results].flat().flatMap(result => result.rows);
}

describe("post-cutover catalog safeguards", () => {
  async function resetCatalog() {
    await prisma.$executeRaw`TRUNCATE "Ingredient","Product","Category","User","AuditLog","StoreSettings","Promotion","Supplier" CASCADE`;
  }
  beforeEach(resetCatalog);
  afterAll(async () => {
    try {
      await resetCatalog();
    } finally {
      await db.close();
    }
  });

  async function open() {
    const manager = await prisma.user.create({ data: { username: "manager", passwordHash: "unused", role: "MANAGER" } });
    const product = await createProduct(prisma, manager, {
      sku: "ORIGINAL", name: "Cake", categoryId: await createCategoryFixture(prisma, "Cake"),
      priceMinor: 100, openingStock: 2,
    });
    await activateValuation(prisma, manager, { requestId: randomUUID(), verified: true,
      items: [{ productId: product.id, quantity: 2, valueMinor: "101" }] });
    return { manager, productId: product.id };
  }

  it("blocks demo seed before any writes after activation", async () => {
    await open();
    const run = spawnSync(process.execPath, ["--import", "tsx", "prisma/seed.demo.ts"], {
      env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL }, encoding: "utf8",
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("valuation activation");
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.product.count()).toBe(1);
  });

  it("detects a missing physical valuation", async () => {
    const { productId } = await open();
    await prisma.productValuation.delete({ where: { productId } });
    expect(await checkBalances()).toContainEqual({ missing_valuation: productId });
  });

  it("distinguishes manual notes from sales including historical free text", async () => {
    const { manager, productId } = await open();
    const { movement } = await adjustStock(prisma, manager, { productId, delta: -1, reason: "SALE" });
    expect(movement.reason).not.toBe("SALE");
    await prisma.inventoryMovement.update({ where: { id: movement.id }, data: { reason: "SALE" } });
    expect(await checkBalances()).toEqual([]);
  });
});
