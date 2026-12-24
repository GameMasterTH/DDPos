import "dotenv/config";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "@/lib/server/session";
import {
  createIngredient,
  createIngredientReceiptDraft,
  postIngredientReceipt,
  reconcileIngredient,
} from "@/modules/ingredients/service";
import { completeBatch, planBatch, returnIngredient, startBatch } from "@/modules/production/service";
import { adjustStock } from "@/modules/inventory/service";
import { getProductionWorkspace } from "@/modules/production/queries";
import { setProductActive } from "@/modules/products/service";
import { setBundleComponents } from "@/modules/promotions/service";
import { publishRecipe } from "@/modules/recipes/service";
import { createSupplier } from "@/modules/suppliers/service";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";
import { activateTestValuation, createCategoryFixture } from "./fixtures";

const testDbUrl = process.env.TEST_DATABASE_URL;
if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") {
  throw new Error("Production integration tests require isolated TEST_DATABASE_URL for ddpos_test.");
}
const databaseUrl = new URL(testDbUrl);

type StartResult = Awaited<ReturnType<typeof startBatch>>;

function startWorker() {
  const name = `production-start-${randomUUID()}`;
  const url = new URL(databaseUrl);
  url.searchParams.set("application_name", name);
  return { name, db: createCliDb(url.href) };
}

async function waitForBlock(observer: PoolClient, name: string, blockers: number[]) {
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

describe("Bakery production", () => {
  let db: CliDbHandle;
  let manager: AuthUser;
  let categoryId: string;
  let productId: string;
  let flourId: string;
  let eggId: string;
  let flourLotId: string;
  let eggLotId: string;
  let recipeId: string;

  beforeAll(async () => {
    db = createCliDb(databaseUrl.href);
    const { rows: [target] } = await db.pool.query<{ database: string }>("SELECT current_database() AS database");
    expect(target.database).toBe("ddpos_test");
  });

  afterAll(async () => db?.close());

  beforeEach(async () => {
    const { prisma } = db;
    const fixtureId = randomUUID();
    manager = await prisma.user.create({
      data: { username: `m-${fixtureId}`, role: "MANAGER", active: true, passwordHash: "unused-by-domain-fixture" },
      select: { id: true, username: true, role: true },
    });
    categoryId = await createCategoryFixture(prisma, fixtureId);
    productId = (await prisma.product.create({
      data: { sku: fixtureId, categoryId, name: "Brownie", priceMinor: 1200 },
      select: { id: true },
    })).id;

    const egg = await createIngredient(prisma, manager, {
      code: `EG-${fixtureId}`, name: "Egg", baseUnit: "PCS", lowStockThreshold: "0",
    });
    const flour = await createIngredient(prisma, manager, {
      code: `FL-${fixtureId}`, name: "Flour", baseUnit: "G", lowStockThreshold: "0",
    });
    eggId = egg.id;
    flourId = flour.id;
    const receipt = await createIngredientReceiptDraft(prisma, manager, {
      requestId: randomUUID(),
      opening: true,
      supplierId: null,
      items: [
        { ingredientId: flourId, quantity: "10.025", totalCostMinor: 2_005 },
        { ingredientId: eggId, quantity: "8", totalCostMinor: 1_600 },
      ],
    });
    const posted = await postIngredientReceipt(prisma, manager, { receiptId: receipt.id, requestId: randomUUID() });
    const flourLot = posted.items.find((item) => item.ingredientId === flourId)?.lotId;
    const eggLot = posted.items.find((item) => item.ingredientId === eggId)?.lotId;
    if (!flourLot || !eggLot) throw new Error("Production fixtures require posted ingredient lots");
    flourLotId = flourLot;
    eggLotId = eggLot;
    recipeId = (await publishRecipe(prisma, manager, {
      productId,
      previousVersion: 0,
      expectedYield: 30,
      items: [
        { ingredientId: flourId, quantity: "5.5" },
        { ingredientId: eggId, quantity: "2" },
      ],
    })).id;
  });

  function planInput() {
    return { requestId: randomUUID(), recipeId, plannedYield: 30 };
  }

  function plan() {
    return planBatch(db.prisma, manager, planInput());
  }

  function startInput(batchId: string) {
    return {
      batchId,
      requestId: randomUUID(),
      consumptions: [
        { lotId: flourLotId, quantity: "6" },
        { lotId: eggLotId, quantity: "1" },
      ],
    };
  }

  async function startNewBatch() {
    const { batchId } = await plan();
    const input = startInput(batchId);
    const started = await startBatch(db.prisma, manager, input);
    return { batchId, input, started };
  }

  async function receiveFlour(quantity: string, totalCostMinor: number, expiresAt?: string) {
    const { prisma } = db;
    const supplier = await createSupplier(prisma, manager, { name: `flour-${randomUUID()}` });
    const receipt = await createIngredientReceiptDraft(prisma, manager, {
      requestId: randomUUID(), opening: false, supplierId: supplier.id,
      items: [{ ingredientId: flourId, quantity, totalCostMinor, expiresAt }],
    });
    const posted = await postIngredientReceipt(prisma, manager, { receiptId: receipt.id, requestId: randomUUID() });
    const lotId = posted.items[0].lotId;
    if (!lotId) throw new Error("Missing posted flour lot");
    return lotId;
  }

  async function returnInput(batchId: string, lotId = flourLotId) {
    const original = (await readBatch(batchId)).items.flatMap((item) => item.movements)
      .find((movement) => movement.lotId === lotId && movement.reason === "PRODUCTION_USE");
    if (!original) throw new Error("Missing production issue");
    return {
      batchId, requestId: randomUUID(), originalMovementId: original.id,
      quantity: "1", reason: "Unused ingredient",
    };
  }

  function readBatch(batchId: string) {
    return db.prisma.productionBatch.findUniqueOrThrow({
      where: { id: batchId },
      include: {
        operations: { orderBy: { requestId: "asc" } },
        output: true,
        items: {
          orderBy: { ingredientId: "asc" },
          include: { movements: { orderBy: { id: "asc" } } },
        },
      },
    });
  }

  async function expectIngredientsAfterOneStart() {
    await expect(reconcileIngredient(db.prisma, manager, { ingredientId: flourId })).resolves.toMatchObject({
      reconciled: true,
      ingredient: { quantity: "4.025", totalValueMinor: "805" },
      lots: [{ lotId: flourLotId, quantity: "4.025", totalValueMinor: 805 }],
    });
    await expect(reconcileIngredient(db.prisma, manager, { ingredientId: eggId })).resolves.toMatchObject({
      reconciled: true,
      ingredient: { quantity: "7", totalValueMinor: "1400" },
      lots: [{ lotId: eggLotId, quantity: "7", totalValueMinor: 1400 }],
    });
  }

  it("allows only one start when separate connections contend on an insufficient lot", async () => {
    const firstBatch = await plan();
    // Different outputs ensure that contention really reaches the shared ingredients.
    const otherProduct = await db.prisma.product.create({
      data: { sku: randomUUID(), categoryId, name: "Other brownie", priceMinor: 1500 },
    });
    const otherRecipe = await publishRecipe(db.prisma, manager, {
      productId: otherProduct.id, previousVersion: 0, expectedYield: 30,
      items: [{ ingredientId: flourId, quantity: "6" }, { ingredientId: eggId, quantity: "1" }],
    });
    const secondBatch = await planBatch(db.prisma, manager, { ...planInput(), recipeId: otherRecipe.id });
    const firstInput = startInput(firstBatch.batchId);
    const secondInput = startInput(secondBatch.batchId);
    const before = await readBatch(secondBatch.batchId);
    const barrier = await db.pool.connect();
    const firstWorker = startWorker();
    const secondWorker = startWorker();
    const pending: Promise<PromiseSettledResult<StartResult>[]>[] = [];
    let barrierActive = false;
    try {
      await barrier.query("BEGIN");
      barrierActive = true;
      const { rows: [lock] } = await barrier.query<{ pid: number }>(
        'SELECT pg_backend_pid() AS pid FROM "IngredientLot" WHERE "id" = $1 FOR NO KEY UPDATE',
        [flourLotId],
      );

      const first = Promise.allSettled([startBatch(firstWorker.db.prisma, manager, firstInput)]);
      pending.push(first);
      const firstPid = await waitForBlock(barrier, firstWorker.name, [lock.pid]);
      const second = Promise.allSettled([startBatch(secondWorker.db.prisma, manager, secondInput)]);
      pending.push(second);
      await waitForBlock(barrier, secondWorker.name, [lock.pid, firstPid]);
      await barrier.query("ROLLBACK");
      barrierActive = false;

      const [[winner], [loser]] = await Promise.all([first, second]);
      expect(winner).toMatchObject({ status: "fulfilled", value: { batchId: firstBatch.batchId, status: "IN_PROGRESS" } });
      expect(loser).toMatchObject({ status: "rejected", reason: { code: "OUT_OF_STOCK" } });
      expect(await readBatch(secondBatch.batchId)).toEqual(before);
      expect(await db.prisma.auditLog.count({
        where: { entityId: secondBatch.batchId, action: "PRODUCTION_STARTED" },
      })).toBe(0);
      expect(await readBatch(firstBatch.batchId)).toMatchObject({
        status: "IN_PROGRESS",
        totalCostMinor: BigInt(1400),
      });
      await expectIngredientsAfterOneStart();
    } finally {
      try {
        if (barrierActive) await barrier.query("ROLLBACK");
      } finally {
        barrier.release();
        await Promise.all(pending);
        await Promise.all([firstWorker.db.close(), secondWorker.db.close()]);
      }
    }
  });

  it("replays planning and starting, records actual lot consumption and rejects changed payloads", async () => {
    const { prisma } = db;
    const input = planInput();
    const planned = await planBatch(prisma, manager, input);
    await expect(planBatch(prisma, manager, input)).resolves.toEqual(planned);
    await expect(planBatch(prisma, manager, { ...input, plannedYield: 60 })).rejects.toMatchObject({ code: "CONFLICT" });
    const request = startInput(planned.batchId);
    const started = await startBatch(prisma, manager, request);
    await expect(startBatch(prisma, manager, {
      ...request,
      consumptions: [{ lotId: eggLotId, quantity: "1" }, { lotId: flourLotId, quantity: "6.000" }],
    })).resolves.toEqual(started);
    await expect(startBatch(prisma, manager, {
      ...request,
      consumptions: [{ lotId: flourLotId, quantity: "5.5" }, { lotId: eggLotId, quantity: "1" }],
    })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(startBatch(prisma, manager, { ...request, requestId: randomUUID() })).rejects.toMatchObject({ code: "CONFLICT" });

    const batch = await readBatch(planned.batchId);
    expect(batch).toMatchObject({ status: "IN_PROGRESS", recipeId, totalCostMinor: BigInt(1400) });
    const flour = batch.items.find((item) => item.ingredientId === flourId);
    const egg = batch.items.find((item) => item.ingredientId === eggId);
    expect(flour?.plannedQuantity.toFixed()).toBe("5.5");
    expect(egg?.plannedQuantity.toFixed()).toBe("2");
    expect(flour?.consumedQuantity.toFixed()).toBe("6");
    expect(egg?.consumedQuantity.toFixed()).toBe("1");
    expect(flour?.costMinor).toBe(BigInt(1200));
    expect(egg?.costMinor).toBe(BigInt(200));
    expect(flour?.movements).toEqual([expect.objectContaining({
      lotId: flourLotId, ingredientId: flourId, valueDeltaMinor: -1200,
    })]);
    expect(flour?.movements[0].quantityDelta.toFixed()).toBe("-6");
    expect(egg?.movements).toEqual([expect.objectContaining({ lotId: eggLotId, valueDeltaMinor: -200 })]);
    expect(egg?.movements[0].quantityDelta.toFixed()).toBe("-1");
    expect(await prisma.auditLog.count({ where: { entityId: planned.batchId, action: "PRODUCTION_PLANNED" } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { entityId: planned.batchId, action: "PRODUCTION_STARTED" } })).toBe(1);
    await expectIngredientsAfterOneStart();
  });

  it("attributes consumption within one recipe ingredient to each selected lot's cost", async () => {
    const { prisma } = db;
    const supplier = await createSupplier(prisma, manager, { name: `flour-${randomUUID()}` });
    const draft = await createIngredientReceiptDraft(prisma, manager, {
      requestId: randomUUID(), opening: false, supplierId: supplier.id,
      items: [{ ingredientId: flourId, quantity: "6.005", totalCostMinor: 3603, supplierLot: "FLOUR2" }],
    });
    const receipt = await postIngredientReceipt(prisma, manager, { receiptId: draft.id, requestId: randomUUID() });
    const newLotId = receipt.items[0].lotId;
    if (!newLotId) throw new Error("Production lot costing fixture requires a second lot");
    const { batchId } = await plan();
    await startBatch(prisma, manager, {
      batchId,
      requestId: randomUUID(),
      consumptions: [
        { lotId: flourLotId, quantity: "4.5" },
        { lotId: newLotId, quantity: "1.5" },
        { lotId: eggLotId, quantity: "1" },
      ],
    });
    const batch = await readBatch(batchId);
    const flour = batch.items.find((item) => item.ingredientId === flourId);
    expect(batch.totalCostMinor).toBe(BigInt(2000));
    expect(flour?.consumedQuantity.toFixed()).toBe("6");
    expect(flour?.costMinor).toBe(BigInt(1800));
    expect(flour?.movements.map(({ lotId, quantityDelta, valueDeltaMinor }) => ({
      lotId, quantity: quantityDelta.toFixed(), valueDeltaMinor,
    }))).toEqual(expect.arrayContaining([
      { lotId: flourLotId, quantity: "-4.5", valueDeltaMinor: -900 },
      { lotId: newLotId, quantity: "-1.5", valueDeltaMinor: -900 },
    ]));
    expect(flour?.movements).toHaveLength(2);
    await expect(reconcileIngredient(prisma, manager, { ingredientId: flourId })).resolves.toMatchObject({
      reconciled: true,
      ingredient: { quantity: "10.03", totalValueMinor: "3808" },
      lots: expect.arrayContaining([
        expect.objectContaining({ lotId: flourLotId, quantity: "5.525", totalValueMinor: 1105 }),
        expect.objectContaining({ lotId: newLotId, quantity: "4.505", totalValueMinor: 2703 }),
      ]),
    });
  });

  it("posts 28 sellable units and waste 2 once, and replays the original start after completion", async () => {
    const { prisma } = db;
    const { batchId, input, started } = await startNewBatch();
    await activateTestValuation(prisma, manager, productId);
    const completion = { batchId, requestId: randomUUID(), actualYield: 28, waste: 2 };

    const completed = await completeBatch(prisma, manager, completion);
    expect(completed).toMatchObject({ batchId, status: "COMPLETED" });
    await expect(completeBatch(prisma, manager, completion)).resolves.toEqual(completed);
    await expect(completeBatch(prisma, manager, { ...completion, actualYield: 27, waste: 3 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(completeBatch(prisma, manager, { ...completion, requestId: randomUUID() })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(startBatch(prisma, manager, input)).resolves.toEqual(started);

    expect(await readBatch(batchId)).toMatchObject({
      recipeId, status: "COMPLETED", plannedYield: 30, actualYield: 28, waste: 2, totalCostMinor: BigInt(1400),
    });
    const movements = await prisma.inventoryMovement.findMany({ where: { productId } });
    expect(movements).toEqual([expect.objectContaining({ batchId, productId, delta: 28, actorId: manager.id })]);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: productId } })).toMatchObject({ stockQty: 28 });
    expect(await prisma.auditLog.count({ where: { entityId: batchId, action: "PRODUCTION_COMPLETED" } })).toBe(1);
    await expectIngredientsAfterOneStart();
  });

  it("records zero yield with the consumed cost and no finished stock or output ledger entry", async () => {
    const { prisma } = db;
    const { batchId } = await startNewBatch();
    const input = { batchId, requestId: randomUUID(), actualYield: 0, waste: 30 };
    const completed = await completeBatch(prisma, manager, input);
    expect(completed).toMatchObject({ batchId, status: "COMPLETED" });
    await expect(completeBatch(prisma, manager, input)).resolves.toEqual(completed);
    expect(await readBatch(batchId)).toMatchObject({
      status: "COMPLETED", actualYield: 0, waste: 30, totalCostMinor: BigInt(1400),
    });
    expect(await prisma.inventoryMovement.count({ where: { productId } })).toBe(0);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: productId } })).toMatchObject({ stockQty: 0 });
    expect(await prisma.auditLog.count({ where: { entityId: batchId, action: "PRODUCTION_COMPLETED" } })).toBe(1);
    await expectIngredientsAfterOneStart();
  });

  it("uses the Bangkok label date through its last instant and rejects new issues and returns after expiry", async () => {
    const { prisma } = db;
    const lotId = await receiveFlour("5", 500, "2030-07-09");
    const first = await plan();
    const second = await plan();
    const inputs = [first, second].map(({ batchId }) => ({
      ...startInput(batchId),
      consumptions: [{ lotId, quantity: "1" }, { lotId: eggLotId, quantity: "1" }],
    }));

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2030-07-09T16:59:59.999Z"));
      await expect(startBatch(prisma, manager, inputs[0])).resolves.toMatchObject({ status: "IN_PROGRESS" });
      const correction = await returnInput(first.batchId, lotId);
      const before = await Promise.all([readBatch(first.batchId), readBatch(second.batchId)]);
      vi.setSystemTime(new Date("2030-07-09T17:00:00.000Z"));
      await expect(startBatch(prisma, manager, inputs[1])).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(returnIngredient(prisma, manager, correction)).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await Promise.all([readBatch(first.batchId), readBatch(second.batchId)])).toEqual(before);
      const workspace = await getProductionWorkspace(prisma, manager, { page: 1, batchId: second.batchId });
      expect(workspace.lots.map(({ id }) => id)).not.toContain(lotId);
      expect(await prisma.ingredientLot.findUniqueOrThrow({ where: { id: lotId } })).toMatchObject({
        totalValueMinor: 400,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("requires every planned recipe ingredient before cutting stock", async () => {
    const { prisma } = db;
    const { batchId } = await plan();
    const before = await readBatch(batchId);
    const input = startInput(batchId);
    await expect(startBatch(prisma, manager, { ...input, consumptions: [input.consumptions[0]] }))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await readBatch(batchId)).toEqual(before);
    expect(await prisma.ingredientMovement.count({ where: { lotId: flourLotId } })).toBe(1);
  });

  it("returns unused stock at the issued cost and keeps an auditable replay after close", async () => {
    const { prisma } = db;
    const { batchId } = await startNewBatch();
    const input = await returnInput(batchId);
    const result = await returnIngredient(prisma, manager, input);
    await expect(returnIngredient(prisma, manager, { ...input, quantity: "1.000" })).resolves.toEqual(result);
    await expect(returnIngredient(prisma, manager, { ...input, reason: "Changed reason" })).rejects.toMatchObject({ code: "CONFLICT" });
    const batch = await readBatch(batchId);
    expect(batch.totalCostMinor).toBe(BigInt(1200));
    const flour = batch.items.find((item) => item.ingredientId === flourId);
    expect(flour?.consumedQuantity.toFixed()).toBe("5");
    expect(flour?.costMinor).toBe(BigInt(1000));
    const correction = flour?.movements.find((movement) => movement.reason === "PRODUCTION_RETURN");
    expect(correction).toMatchObject({
      lotId: flourLotId, originalMovementId: input.originalMovementId, correctionReason: input.reason,
      valueDeltaMinor: 200, actorId: manager.id,
    });
    expect(correction?.quantityDelta.toFixed()).toBe("1");
    const workspace = await getProductionWorkspace(prisma, manager, { page: 1, batchId });
    expect(workspace.batch?.items.find(({ ingredientId }) => ingredientId === flourId)?.movements)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ id: input.originalMovementId, returnableQuantity: "5" }),
        expect.objectContaining({ id: correction?.id, returnableQuantity: null }),
      ]));
    const audit = await prisma.auditLog.findMany({ where: { entityId: batchId, action: "PRODUCTION_INGREDIENT_RETURNED" } });
    expect(audit).toMatchObject([{
      actorId: manager.id, metadata: {
        movementId: correction?.id, originalMovementId: input.originalMovementId, reason: input.reason,
      },
    }]);
    await expect(reconcileIngredient(prisma, manager, { ingredientId: flourId })).resolves.toMatchObject({
      reconciled: true,
      ingredient: { quantity: "5.025", totalValueMinor: "1005" },
      lots: [{ lotId: flourLotId, quantity: "5.025", totalValueMinor: 1005 }],
    });

    await activateTestValuation(prisma, manager, productId);
    await completeBatch(prisma, manager, { batchId, requestId: randomUUID(), actualYield: 28, waste: 2 });
    await expect(returnIngredient(prisma, manager, input)).resolves.toEqual(result);
    await expect(returnIngredient(prisma, manager, { ...input, requestId: randomUUID() })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await readBatch(batchId)).output?.valueDeltaMinor).toBe(BigInt(1200));
  });

  it("rounds issue and return cost half up and restores the last satang residual", async () => {
    const { prisma } = db;
    const lotId = await receiveFlour("2", 101);
    const first = await plan();
    const second = await plan();
    for (const { batchId } of [first, second]) {
      await startBatch(prisma, manager, {
        ...startInput(batchId),
        consumptions: [{ lotId, quantity: "1" }, { lotId: eggLotId, quantity: "1" }],
      });
    }
    const costs = await prisma.ingredientMovement.findMany({
      where: { lotId, reason: "PRODUCTION_USE" },
      select: { valueDeltaMinor: true },
      orderBy: { valueDeltaMinor: "asc" },
    });
    expect(costs.map(({ valueDeltaMinor }) => valueDeltaMinor)).toEqual([-51, -50]);
    const original = await returnInput(first.batchId, lotId);
    await returnIngredient(prisma, manager, { ...original, quantity: "0.5" });
    await returnIngredient(prisma, manager, { ...original, requestId: randomUUID(), quantity: "0.5" });
    await returnIngredient(prisma, manager, await returnInput(second.batchId, lotId));
    const returns = await prisma.ingredientMovement.findMany({
      where: { originalMovementId: original.originalMovementId },
      select: { valueDeltaMinor: true },
      orderBy: { valueDeltaMinor: "desc" },
    });
    expect(returns.map(({ valueDeltaMinor }) => valueDeltaMinor)).toEqual([26, 25]);
    const lot = await prisma.ingredientLot.findUniqueOrThrow({ where: { id: lotId } });
    expect(lot.quantity.toFixed()).toBe("2");
    expect(lot.totalValueMinor).toBe(101);
  });

  it("serializes independent concurrent returns without restoring more than the original issue", async () => {
    const { prisma } = db;
    const { batchId } = await startNewBatch();
    const input = await returnInput(batchId);
    const second = startWorker();
    try {
      const results = await Promise.allSettled([
        returnIngredient(prisma, manager, { ...input, quantity: "4" }),
        returnIngredient(second.db.prisma, manager, { ...input, quantity: "4", requestId: randomUUID() }),
      ]);
      expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
      expect(results).toContainEqual(expect.objectContaining({ status: "rejected", reason: expect.objectContaining({ code: "CONFLICT" }) }));
      expect(await prisma.ingredientMovement.count({ where: { originalMovementId: input.originalMovementId } })).toBe(1);
      expect((await readBatch(batchId)).totalCostMinor).toBe(BigInt(600));
    } finally {
      await second.db.close();
    }
  });

  it("validates return permissions, source, units, and required lines for sellable output", async () => {
    const { prisma } = db;
    const { batchId } = await startNewBatch();
    const input = await returnInput(batchId, eggLotId);
    const before = await readBatch(batchId);
    await expect(returnIngredient(prisma, { ...manager, role: "CASHIER" }, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(returnIngredient(prisma, manager, { ...input, originalMovementId: randomUUID() })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(returnIngredient(prisma, manager, { ...input, quantity: "0.5" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(returnIngredient(prisma, { ...manager, id: randomUUID() }, input)).rejects.toMatchObject({ code: "P2003" });
    expect(await readBatch(batchId)).toEqual(before);
    await expectIngredientsAfterOneStart();
    await returnIngredient(prisma, manager, input);
    await activateTestValuation(prisma, manager, productId);
    const completion = { batchId, requestId: randomUUID(), actualYield: 28, waste: 2 };
    await expect(completeBatch(prisma, manager, completion)).rejects.toMatchObject({ code: "CONFLICT" });
    await completeBatch(prisma, manager, { ...completion, actualYield: 0, waste: 30 });
    expect(await readBatch(batchId)).toMatchObject({ status: "COMPLETED", totalCostMinor: BigInt(1200), output: null });
  });

  async function changeOutput(state: "inactive" | "bundle") {
    const { prisma } = db;
    if (state === "inactive") {
      await setProductActive(prisma, manager, { id: productId, active: false });
    } else {
      const component = await prisma.product.create({
        data: { sku: randomUUID(), categoryId, name: "Physical component", priceMinor: 1200 },
      });
      await setBundleComponents(prisma, manager, {
        bundleProductId: productId,
        components: [{ componentProductId: component.id, qty: 1 }],
      });
    }
  }

  it.each(["inactive", "bundle"] as const)("rejects starting after the output becomes %s", async (state) => {
    const { prisma } = db;
    const { batchId } = await plan();
    const before = await readBatch(batchId);
    await changeOutput(state);
    await expect(startBatch(prisma, manager, startInput(batchId))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await readBatch(batchId)).toEqual(before);
    expect(await prisma.ingredientMovement.count({ where: { lotId: { in: [flourLotId, eggLotId] } } })).toBe(2);
    for (const [ingredientId, quantity] of [[flourId, "10.025"], [eggId, "8"]]) {
      await expect(reconcileIngredient(prisma, manager, { ingredientId })).resolves.toMatchObject({
        reconciled: true, ingredient: { quantity },
      });
    }
  });

  it.each(["inactive", "bundle"] as const)("rejects completion after the output becomes %s", async (state) => {
    const { prisma } = db;
    const { batchId } = await startNewBatch();
    const before = await readBatch(batchId);
    await changeOutput(state);
    await activateTestValuation(prisma, manager, productId);
    await expect(completeBatch(prisma, manager, { batchId, requestId: randomUUID(), actualYield: 28, waste: 2 }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(await readBatch(batchId)).toEqual(before);
    expect(await prisma.inventoryMovement.count({ where: { productId } })).toBe(0);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: productId } })).toMatchObject({ stockQty: 0 });
    expect(await prisma.auditLog.count({ where: { entityId: batchId, action: "PRODUCTION_COMPLETED" } })).toBe(0);
    await expectIngredientsAfterOneStart();
  });

  it("preserves the historical recipe and consumption snapshot when a new recipe publishes", async () => {
    const { prisma } = db;
    const { batchId } = await startNewBatch();
    await completeBatch(prisma, manager, { batchId, requestId: randomUUID(), actualYield: 0, waste: 30 });
    const before = await readBatch(batchId);
    const revised = await publishRecipe(prisma, manager, {
      productId, previousVersion: 1, expectedYield: 24,
      items: [{ ingredientId: flourId, quantity: "3.125" }],
    });
    expect(revised.id).not.toBe(recipeId);
    expect(revised.version).toBe(2);
    expect(before.recipeId).toBe(recipeId);
    expect(before.status).toBe("COMPLETED");
    expect(before.recipeSnapshot).toMatchObject({
      recipeId, version: 1, expectedYield: 30,
      items: expect.arrayContaining([
        expect.objectContaining({ ingredientId: flourId, quantity: "5.5", baseUnit: "G" }),
        expect.objectContaining({ ingredientId: eggId, quantity: "2", baseUnit: "PCS" }),
      ]),
    });
    expect(before.totalCostMinor).toBe(BigInt(1400));
    expect(await readBatch(batchId)).toEqual(before);
    await expectIngredientsAfterOneStart();
  });

  it("denies a cashier's attempts to plan, start or complete a batch", async () => {
    const { prisma } = db;
    const cashier = await prisma.user.create({
      data: { username: `c-${randomUUID()}`, role: "CASHIER", active: true, passwordHash: "unused-by-domain-fixture" },
      select: { id: true, role: true, username: true },
    });
    const { batchId } = await plan();
    const before = await readBatch(batchId);
    await expect(getProductionWorkspace(prisma, cashier, { page: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(planBatch(prisma, cashier, planInput())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(startBatch(prisma, cashier, startInput(batchId))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(completeBatch(prisma, cashier, { batchId, requestId: randomUUID(), actualYield: 28, waste: 2 }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await readBatch(batchId)).toEqual(before);
    expect(await prisma.auditLog.count({ where: { actorId: cashier.id } })).toBe(0);
    expect(await prisma.inventoryMovement.count({ where: { productId } })).toBe(0);
    expect(await prisma.ingredientMovement.count({
      where: { ingredientId: { in: [flourId, eggId] } },
    })).toBe(2);
  });

  it("rejects unvalued output and rolls back a late foreign key failure before retry", async () => {
    const { prisma } = db;
    const { batchId } = await startNewBatch();
    const before = await readBatch(batchId);
    const input = { batchId, requestId: randomUUID(), actualYield: 28, waste: 2 };
    await expect(completeBatch(prisma, manager, input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await readBatch(batchId)).toEqual(before);
    const activation = await activateTestValuation(prisma, manager, productId);
    await prisma.valuationActivation.update({ where: { id: activation.id }, data: { effectiveAt: new Date(Date.now() + 86400000) } });
    await expect(completeBatch(prisma, manager, input)).rejects.toMatchObject({ code: "CONFLICT" });
    await prisma.valuationActivation.update({ where: { id: activation.id }, data: { effectiveAt: activation.effectiveAt } });
    await expect(completeBatch(prisma, { ...manager, id: randomUUID() }, input)).rejects.toMatchObject({ code: "P2003" });
    expect(await readBatch(batchId)).toEqual(before);
    const read = () => prisma.product.findUniqueOrThrow({ where: { id: productId }, include: { valuation: true } });
    expect(await read()).toMatchObject({ stockQty: 0, valuation: { totalValueMinor: BigInt(0) } });
    const results = await Promise.all([completeBatch(prisma, manager, input), completeBatch(prisma, manager, input)]);
    expect(results[0]).toEqual(results[1]);
    expect(await read()).toMatchObject({ stockQty: 28, valuation: { totalValueMinor: BigInt(1400) } });
    await expect(adjustStock(prisma, manager, { productId, delta: -1, reason: "Stock count" }))
      .resolves.toMatchObject({ stockQty: 27 });
    expect(await read()).toMatchObject({ stockQty: 27, valuation: { totalValueMinor: BigInt(1350) } });
    expect((await readBatch(batchId)).output?.valueDeltaMinor).toBe(BigInt(1400));
  });

  it("rolls back balances and snapshots if posting the lot ledger fails", async () => {
    const { prisma } = db;
    const { batchId } = await plan();
    const before = await readBatch(batchId);
    const input = startInput(batchId);
    await expect(startBatch(prisma, { ...manager, id: randomUUID() }, input)).rejects.toMatchObject({ code: "P2003" });
    expect(await readBatch(batchId)).toEqual(before);
    await expect(reconcileIngredient(prisma, manager, { ingredientId: flourId })).resolves.toMatchObject({
      reconciled: true, ingredient: { quantity: "10.025", totalValueMinor: "2005" },
    });
    await startBatch(prisma, manager, input);
    await expectIngredientsAfterOneStart();
  });

  it("rejects duplicate lots, fractional pieces, and replay by another manager", async () => {
    const { prisma } = db;
    const { batchId } = await plan();
    const input = startInput(batchId);
    const [flour, egg] = input.consumptions;
    for (const consumptions of [[flour, flour, egg], [flour, { ...egg, quantity: "0.5" }]]) {
      await expect(startBatch(prisma, manager, { ...input, consumptions })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    }
    await startBatch(prisma, manager, input);
    await expect(startBatch(prisma, { ...manager, id: randomUUID() }, input)).rejects.toMatchObject({ code: "CONFLICT" });
    await expectIngredientsAfterOneStart();
  });
});
