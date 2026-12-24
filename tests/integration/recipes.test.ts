import "dotenv/config";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type AuthUser } from "@/lib/server/session";
import { listRecipeRevisions, publishRecipe } from "@/modules/recipes/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

const testDbUrl = process.env.TEST_DATABASE_URL;
if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") {
  throw new Error("Recipe integration tests require isolated TEST_DATABASE_URL for ddpos_test.");
}
const databaseUrl = new URL(testDbUrl);

function publicationWorker() {
  const name = `recipe-publish-${randomUUID()}`;
  const url = new URL(databaseUrl);
  url.searchParams.set("application_name", name);
  return { name, db: createCliDb(url.href) };
}

async function waitForPublicationBlock(observer: PoolClient, name: string, blockers: number[]) {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    await observer.query("SELECT pg_stat_clear_snapshot()");
    const { rows: [waiting] } = await observer.query<{ pid: number }>(
      "SELECT pid FROM pg_stat_activity WHERE application_name = $1 AND pg_blocking_pids(pid) && $2::int[]",
      [name, blockers],
    );
    if (waiting) return waiting.pid;
    await delay(20);
  }
  throw new Error(`Expected PostgreSQL lock contention from ${name}`);
}

describe("Recipe publication", () => {
  let database: CliDbHandle;
  let manager: AuthUser;
  let productId: string;
  let flourId: string;
  let eggId: string;

  beforeAll(async () => {
    database = createCliDb(databaseUrl.href);
    const { rows } = await database.pool.query<{ name: string }>("SELECT current_database() AS name");
    expect(rows[0]?.name).toBe("ddpos_test");
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    const fixtureId = randomUUID();
    const client = database.prisma;
    manager = await client.user.create({
      data: { username: fixtureId, passwordHash: "unused-in-recipe-tests", role: "MANAGER" },
      select: { id: true, role: true, username: true },
    });
    const categoryId = await createCategoryFixture(client, fixtureId);
    productId = (await client.product.create({
      data: { sku: fixtureId, name: "Brownie", categoryId, priceMinor: 4_500 },
    })).id;
    flourId = (await client.ingredient.create({
      data: { code: `FL-${fixtureId}`, name: "Flour", baseUnit: "G" },
    })).id;
    eggId = (await client.ingredient.create({
      data: { code: `EG-${fixtureId}`, name: "Eggs", baseUnit: "PCS" },
    })).id;
  });

  function input() {
    return {
      productId,
      previousVersion: 0,
      expectedYield: 30,
      items: [
        { ingredientId: flourId, quantity: "180.125" },
        { ingredientId: eggId, quantity: "4" },
      ],
    };
  }

  it("publishes new revisions without rewriting prior quantities, yield or identity", async () => {
    const initial = await publishRecipe(database.prisma, manager, input());
    const next = await publishRecipe(database.prisma, manager, {
      ...input(),
      previousVersion: 1,
      expectedYield: 24,
      items: [{ ingredientId: flourId, quantity: "154.25" }],
    });

    expect(initial).toMatchObject({ version: 1, expectedYield: 30, active: true });
    expect(next).toMatchObject({ version: 2, expectedYield: 24, active: true });
    expect(next.id).not.toBe(initial.id);
    const revisions = await listRecipeRevisions(database.prisma, manager, productId);
    expect(revisions).toEqual([next, { ...initial, active: false }]);
    expect(revisions[1].items).toEqual(expect.arrayContaining([
      expect.objectContaining({ ingredientId: flourId, quantity: "180.125", baseUnit: "G" }),
      expect.objectContaining({ ingredientId: eggId, quantity: "4", baseUnit: "PCS" }),
    ]));
    const audits = await database.prisma.auditLog.findMany({
      where: { entityType: "Recipe", entityId: { in: [initial.id, next.id] } },
    });
    expect(audits).toHaveLength(2);
    expect(audits.every(audit => audit.action === "RECIPE_PUBLISHED" && audit.actorId === manager.id)).toBe(true);
    expect(await database.prisma.ingredientMovement.count({ where: { ingredientId: { in: [flourId, eggId] } } })).toBe(0);
    expect(await database.prisma.product.findUnique({ where: { id: productId } })).toMatchObject({ stockQty: 0 });
  });

  it("rejects fractional pieces and preserves the active revision", async () => {
    const initial = await publishRecipe(database.prisma, manager, input());
    await expect(publishRecipe(database.prisma, manager, {
      ...input(),
      previousVersion: 1,
      items: [{ ingredientId: eggId, quantity: "1.5" }],
    })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await listRecipeRevisions(database.prisma, manager, productId)).toEqual([initial]);
  });

  it("rejects inactive ingredients", async () => {
    await database.prisma.ingredient.update({ where: { id: flourId }, data: { active: false } });
    await expect(publishRecipe(database.prisma, manager, input())).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await listRecipeRevisions(database.prisma, manager, productId)).toEqual([]);
  });

  it("rejects a missing ingredient", async () => {
    await expect(publishRecipe(database.prisma, manager, {
      ...input(),
      items: [{ ingredientId: "missing", quantity: "1" }],
    })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await listRecipeRevisions(database.prisma, manager, productId)).toEqual([]);
  });

  it.each([{ active: false }, { isBundle: true }])("rejects an ineligible output %o", async (data) => {
    await database.prisma.product.update({ where: { id: productId }, data });
    await expect(publishRecipe(database.prisma, manager, input())).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await listRecipeRevisions(database.prisma, manager, productId)).toEqual([]);
  });

  it("denies cashier reads and writes", async () => {
    const cashier = { ...manager, role: "CASHIER" } as const;
    await expect(publishRecipe(database.prisma, cashier, input())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(listRecipeRevisions(database.prisma, cashier, productId)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await listRecipeRevisions(database.prisma, manager, productId)).toEqual([]);
  });

  it("allows one new revision when two managers contend for the same output Product", async () => {
    const initial = await publishRecipe(database.prisma, manager, input());
    const competingManager = await database.prisma.user.create({
      data: { username: randomUUID(), passwordHash: "unused-in-recipe-tests", role: "MANAGER" },
      select: { id: true, role: true, username: true },
    });
    const barrier = await database.pool.connect();
    const firstWorker = publicationWorker();
    const secondWorker = publicationWorker();
    const pending: Promise<PromiseSettledResult<Awaited<ReturnType<typeof publishRecipe>>>[]>[] = [];
    let inTransaction = false;
    try {
      await barrier.query("BEGIN");
      inTransaction = true;
      const { rows: [lock] } = await barrier.query<{ pid: number }>(
        'SELECT pg_backend_pid() AS pid FROM "Product" WHERE "id" = $1 FOR NO KEY UPDATE',
        [productId],
      );
      const first = Promise.allSettled([publishRecipe(firstWorker.db.prisma, manager, {
        ...input(), previousVersion: 1, expectedYield: 25,
      })]);
      pending.push(first);
      const firstPid = await waitForPublicationBlock(barrier, firstWorker.name, [lock.pid]);
      const second = Promise.allSettled([publishRecipe(secondWorker.db.prisma, competingManager, {
        ...input(), previousVersion: 1, expectedYield: 28, items: [...input().items].reverse(),
      })]);
      pending.push(second);
      await waitForPublicationBlock(barrier, secondWorker.name, [lock.pid, firstPid]);

      await barrier.query("ROLLBACK");
      inTransaction = false;
      const [[winner], [loser]] = await Promise.all([first, second]);
      expect(winner).toMatchObject({ status: "fulfilled", value: { version: 2, expectedYield: 25 } });
      expect(loser).toMatchObject({ status: "rejected", reason: { code: "CONFLICT" } });
      expect(await listRecipeRevisions(database.prisma, manager, productId)).toMatchObject([
        { version: 2, active: true, expectedYield: 25 },
        { id: initial.id, version: 1, active: false, expectedYield: 30 },
      ]);
      expect(await database.prisma.auditLog.count({
        where: { actorId: competingManager.id, action: "RECIPE_PUBLISHED" },
      })).toBe(0);
    } finally {
      try {
        if (inTransaction) await barrier.query("ROLLBACK");
      } finally {
        barrier.release();
        await Promise.all(pending);
        await Promise.all([firstWorker.db.close(), secondWorker.db.close()]);
      }
    }
  });

  it("rechecks ingredient eligibility after waiting for a stock writer", async () => {
    const initial = await publishRecipe(database.prisma, manager, input());
    const barrier = await database.pool.connect();
    const writer = publicationWorker();
    let inTransaction = false;
    let result: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await barrier.query("BEGIN");
      inTransaction = true;
      await barrier.query('UPDATE "Ingredient" SET "active" = false WHERE "id" = $1', [flourId]);
      const { rows: [lock] } = await barrier.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      result = Promise.allSettled([publishRecipe(writer.db.prisma, manager, { ...input(), previousVersion: 1 })]);
      await waitForPublicationBlock(barrier, writer.name, [lock.pid]);
      await barrier.query("COMMIT");
      inTransaction = false;

      await expect(result).resolves.toEqual([
        { status: "rejected", reason: expect.objectContaining({ code: "CONFLICT" }) },
      ]);
      expect(await listRecipeRevisions(database.prisma, manager, productId)).toMatchObject([
        { id: initial.id, version: 1, active: true },
      ]);
      expect(await database.prisma.auditLog.count({ where: { actorId: manager.id, action: "RECIPE_PUBLISHED" } })).toBe(1);
    } finally {
      try {
        if (inTransaction) await barrier.query("ROLLBACK");
      } finally {
        barrier.release();
        await result;
        await writer.db.close();
      }
    }
  });
});
