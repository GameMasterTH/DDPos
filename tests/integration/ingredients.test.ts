import "dotenv/config";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuthUser } from "@/lib/server/session";
import {
  cancelIngredientReceipt,
  createIngredient,
  createIngredientReceiptDraft,
  listIngredientReceipts,
  listIngredients,
  postIngredientReceipt,
  reconcileIngredient,
  setIngredientActive,
} from "@/modules/ingredients/service";
import type { DraftIngredientReceiptInput } from "@/modules/ingredients/schema";
import { createCliDb, type CliDbHandle } from "../../prisma/cli-db";

const testDbUrl = process.env.TEST_DATABASE_URL;
if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") {
  throw new Error("Ingredient integration tests require isolated TEST_DATABASE_URL for ddpos_test.");
}
const databaseUrl = new URL(testDbUrl);

type Operation<T> = (prisma: CliDbHandle["prisma"]) => Promise<T>;
const makeId = () => randomUUID();

async function raceOnIngredient<T, U>(
  db: CliDbHandle,
  ingredientId: string,
  first: Operation<T>,
  second: Operation<U>,
) {
  const barrier = await db.pool.connect();
  const createWorker = () => {
    const url = new URL(databaseUrl);
    const name = `ingredient-${makeId()}`;
    url.searchParams.set("application_name", name);
    return { name, db: createCliDb(url.href) };
  };
  const firstWorker = createWorker();
  const secondWorker = createWorker();
  let pending: Promise<PromiseSettledResult<T | U>[]> | undefined;
  let barrierActive = false;
  try {
    await barrier.query("BEGIN");
    barrierActive = true;
    const { rows: [lock] } = await barrier.query<{ pid: number }>(
      'SELECT pg_backend_pid() AS pid FROM "Ingredient" WHERE "id"=$1 FOR NO KEY UPDATE', [ingredientId],
    );
    const waitForBlock = async (name: string, blockers: number[]) => {
      const deadline = Date.now() + 2_000;
      while (Date.now() < deadline) {
        await barrier.query("SELECT pg_stat_clear_snapshot()");
        const { rows: [waiting] } = await barrier.query<{ pid: number }>(
          `SELECT pid FROM pg_stat_activity
           WHERE application_name=$1 AND pg_blocking_pids(pid) && $2::int[]`,
          [name, blockers],
        );
        if (waiting) return waiting.pid;
        await delay(20);
      }
      throw new Error(`Expected PostgreSQL lock contention from ${name}`);
    };

    const firstResult = Promise.allSettled([first(firstWorker.db.prisma)]);
    pending = firstResult;
    const pid = await waitForBlock(firstWorker.name, [lock.pid]);
    const results = Promise.allSettled([firstResult.then(([result]) => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    }), second(secondWorker.db.prisma)]);
    pending = results;
    await waitForBlock(secondWorker.name, [lock.pid, pid]);
    await barrier.query("ROLLBACK");
    barrierActive = false;
    return await results;
  } finally {
    try {
      if (barrierActive) await barrier.query("ROLLBACK");
    } finally {
      barrier.release();
      await pending;
      await Promise.all([firstWorker.db.close(), secondWorker.db.close()]);
    }
  }
}

describe("Ingredient receiving", () => {
  let db: CliDbHandle;
  let manager: AuthUser;
  let cashier: AuthUser;
  let supplierId: string;

  beforeAll(async () => {
    db = createCliDb(databaseUrl.href);
    const { rows } = await db.pool.query<{ database: string }>("SELECT current_database() AS database");
    expect(rows[0]?.database).toBe("ddpos_test");
  });
  afterAll(async () => db?.close());

  beforeEach(async () => {
    const { prisma } = db;
    manager = await prisma.user.create({
      data: { username: `m-${makeId()}`, role: "MANAGER", active: true, passwordHash: "unused-by-domain-fixture" },
    });
    cashier = await prisma.user.create({
      data: { username: `c-${makeId()}`, role: "CASHIER", active: true, passwordHash: "unused-by-domain-fixture" },
    });
    supplierId = (await prisma.supplier.create({ data: { name: `supplier-${makeId()}` } })).id;
  });

  function ingredient(baseUnit: "G" | "ML" | "PCS" = "G") {
    return createIngredient(db.prisma, manager, { code: `ingredient-${makeId()}`, name: "Test ingredient", baseUnit, lowStockThreshold: "3" });
  }

  function draftInput(items: DraftIngredientReceiptInput["items"], opening = false): DraftIngredientReceiptInput {
    return { requestId: makeId(), opening, supplierId: opening ? null : supplierId, items };
  }

  function draft(items: DraftIngredientReceiptInput["items"], opening = false) {
    return createIngredientReceiptDraft(db.prisma, manager, draftInput(items, opening));
  }

  async function assertVirgin(ingredientId: string) {
    const result = await reconcileIngredient(db.prisma, manager, { ingredientId });
    expect(result).toMatchObject({ reconciled: true, lots: [], ingredient: { quantity: "0", totalValueMinor: "0" } });
  }

  it("normalizes and matches replayed drafts without creating lots or changing balances", async () => {
    const flour = await ingredient();
    const input = draftInput([
      { ingredientId: flour.id, quantity: "125.780", totalCostMinor: 8000, supplierLot: "  LOT-A " },
      { ingredientId: flour.id, quantity: "0.002", totalCostMinor: 3300, expiresAt: "2028-02-29" },
    ]);
    const first = await createIngredientReceiptDraft(db.prisma, manager, input);
    const replay = await createIngredientReceiptDraft(db.prisma, manager, {
      ...input,
      items: [input.items[1], { ...input.items[0], quantity: "125.78", supplierLot: "LOT-A" }],
    });
    expect(replay).toEqual(first);
    await expect(createIngredientReceiptDraft(db.prisma, manager, {
      ...input, items: [{ ...input.items[0], totalCostMinor: 8100 }, input.items[1]],
    })).rejects.toMatchObject({ code: "CONFLICT" });
    await assertVirgin(flour.id);
  });

  it("rejects posting if an isolated fixture changes the persisted draft payload", async () => {
    const flour = await ingredient();
    const receipt = await draft([{ ingredientId: flour.id, quantity: "4.012", totalCostMinor: 160 }]);
    await db.prisma.ingredientReceiptItem.update({
      where: { id: receipt.items[0].id },
      data: { totalCostMinor: 170 },
    });

    await expect(postIngredientReceipt(db.prisma, manager, { receiptId: receipt.id, requestId: makeId() }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(await db.prisma.ingredientReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).toMatchObject({
      status: "DRAFT", requestId: null, postedAt: null,
    });
    expect(await db.prisma.auditLog.count({
      where: { entityId: receipt.id, action: "INGREDIENT_RECEIPT_POSTED" },
    })).toBe(0);
    await assertVirgin(flour.id);
  });

  it("replays under observed PostgreSQL contention and reconciles every lot and movement once", async () => {
    const flour = await ingredient();
    const receipt = await draft([
      { ingredientId: flour.id, quantity: "12.001", totalCostMinor: 85, supplierLot: "FLOUR-A", expiresAt: "2028-02-29" },
      { ingredientId: flour.id, quantity: "14.014", totalCostMinor: 101, supplierLot: "FLOUR-B" },
    ]);
    const input = { receiptId: receipt.id, requestId: makeId() };
    const attempt = (prisma: CliDbHandle["prisma"]) => postIngredientReceipt(prisma, manager, input);
    const [first, replay] = await raceOnIngredient(db, flour.id, attempt, attempt);
    expect(first.status).toBe("fulfilled");
    expect(replay).toEqual(first);
    const result = await reconcileIngredient(db.prisma, manager, { ingredientId: flour.id });
    expect(result).toMatchObject({ reconciled: true, ingredient: { quantity: "26.015", totalValueMinor: "186" } });
    expect(result.lots).toHaveLength(2);
    expect(new Set(result.lots.map((lot) => lot.lotId)).size).toBe(2);
    expect(result.lots).toEqual(expect.arrayContaining([
      expect.objectContaining({ supplierLot: "FLOUR-A", expiresAt: "2028-02-29", quantity: "12.001", totalValueMinor: 85 }),
      expect.objectContaining({ supplierLot: "FLOUR-B", expiresAt: null, quantity: "14.014", totalValueMinor: 101 }),
    ]));
    expect(await db.prisma.ingredientMovement.count({ where: { ingredientId: flour.id } })).toBe(2);
    expect(await db.prisma.auditLog.count({
      where: { entityId: receipt.id, action: "INGREDIENT_RECEIPT_POSTED" },
    })).toBe(1);
    await expect(postIngredientReceipt(db.prisma, manager, { ...input, requestId: makeId() })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(postIngredientReceipt(db.prisma, manager, {
      ...input, items: [{ ingredientId: flour.id, quantity: "100", totalCostMinor: 0 }],
    })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    const another = await draft([{ ingredientId: flour.id, quantity: "4.185", totalCostMinor: 55 }]);
    await expect(postIngredientReceipt(db.prisma, manager, { ...input, receiptId: another.id })).rejects.toMatchObject({ code: "CONFLICT" });
    await postIngredientReceipt(db.prisma, manager, { receiptId: another.id, requestId: makeId() });
    await expect(attempt(db.prisma)).resolves.toEqual(first.status === "fulfilled" ? first.value : undefined);
  });

  it("rejects one request ID racing across two receipts with different payloads", async () => {
    const milk = await ingredient("ML");
    const a = await draft([{ ingredientId: milk.id, quantity: "2.051", totalCostMinor: 53 }]);
    const b = await draft([{ ingredientId: milk.id, quantity: "4.002", totalCostMinor: 97 }]);
    const requestId = makeId();
    const [first, second] = await raceOnIngredient(
      db, milk.id,
      (prisma) => postIngredientReceipt(prisma, manager, { receiptId: a.id, requestId }),
      (prisma) => postIngredientReceipt(prisma, manager, { receiptId: b.id, requestId }),
    );
    expect(first).toMatchObject({ status: "fulfilled", value: { id: a.id, status: "RECEIVED" } });
    expect(second).toMatchObject({ status: "rejected", reason: { code: "CONFLICT" } });
    expect(await db.prisma.ingredientReceipt.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({
      status: "DRAFT", requestId: null, postedAt: null,
    });
    expect(await reconcileIngredient(db.prisma, manager, { ingredientId: milk.id })).toMatchObject({
      reconciled: true, ingredient: { quantity: "2.051", totalValueMinor: "53" }, lots: [expect.anything()],
    });
  });

  it("rejects cancellation queued behind a receipt that posts and rejects posting a cancelled draft", async () => {
    const flour = await ingredient();
    const receipt = await draft([{ ingredientId: flour.id, quantity: "1", totalCostMinor: 300 }]);
    const request = { receiptId: receipt.id, requestId: makeId() };
    const [posted, cancellation] = await raceOnIngredient(
      db, flour.id,
      (prisma) => postIngredientReceipt(prisma, manager, request),
      (prisma) => cancelIngredientReceipt(prisma, manager, { receiptId: receipt.id }),
    );
    expect(posted).toMatchObject({ status: "fulfilled", value: { status: "RECEIVED" } });
    expect(cancellation).toMatchObject({ status: "rejected", reason: { code: "CONFLICT" } });
    const another = await draft([{ ingredientId: flour.id, quantity: "2", totalCostMinor: 600 }]);
    const cancelled = await cancelIngredientReceipt(db.prisma, manager, { receiptId: another.id });
    expect(cancelled.status).toBe("CANCELLED");
    await expect(postIngredientReceipt(db.prisma, manager, { receiptId: another.id, requestId: makeId() }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(await reconcileIngredient(db.prisma, manager, { ingredientId: flour.id })).toMatchObject({
      reconciled: true, ingredient: { quantity: "1", totalValueMinor: "300" },
    });
  });

  it("posts only one measured opening balance under contention and preserves each opening lot", async () => {
    const cocoa = await ingredient();
    const first = await draft([
      { ingredientId: cocoa.id, quantity: "20.001", totalCostMinor: 154 },
      { ingredientId: cocoa.id, quantity: "3.002", totalCostMinor: 32 },
    ], true);
    const duplicate = await draft([{ ingredientId: cocoa.id, quantity: "40", totalCostMinor: 70 }], true);
    const [a, b] = await raceOnIngredient(
      db, cocoa.id,
      (prisma) => postIngredientReceipt(prisma, manager, { receiptId: first.id, requestId: makeId() }),
      (prisma) => postIngredientReceipt(prisma, manager, { receiptId: duplicate.id, requestId: makeId() }),
    );
    expect(a).toMatchObject({ status: "fulfilled", value: { opening: true, supplierId: null, status: "RECEIVED" } });
    expect(b).toMatchObject({ status: "rejected", reason: { code: "CONFLICT" } });
    expect(await reconcileIngredient(db.prisma, manager, { ingredientId: cocoa.id })).toMatchObject({
      reconciled: true, ingredient: { quantity: "23.003", totalValueMinor: "186" },
    });
    expect(await db.prisma.ingredientMovement.count({ where: { ingredientId: cocoa.id, reason: "OPENING" } })).toBe(2);
  });

  it("validates whole pieces and rejects all changes when an ingredient was disabled after draft", async () => {
    const eggs = await ingredient("PCS");
    const flour = await ingredient();
    await expect(draft([{ ingredientId: eggs.id, quantity: "0.125", totalCostMinor: 85 }])).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    const receipt = await draft([
      { ingredientId: flour.id, quantity: "11.018", totalCostMinor: 233 },
      { ingredientId: eggs.id, quantity: "10", totalCostMinor: 400 },
    ]);
    await setIngredientActive(db.prisma, manager, { id: eggs.id, active: false });
    await expect(postIngredientReceipt(db.prisma, manager, { receiptId: receipt.id, requestId: makeId() }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(await db.prisma.ingredientReceipt.findUniqueOrThrow({ where: { id: receipt.id } })).toMatchObject({
      status: "DRAFT", requestId: null, postedAt: null,
    });
    await assertVirgin(flour.id);
    await assertVirgin(eggs.id);
  });

  it("preserves the exact quantity limit and leaves the rest of an overflowing receipt untouched", async () => {
    const flour = await ingredient();
    const eggs = await ingredient("PCS");
    const first = await draft([{ ingredientId: flour.id, quantity: "999999999999999.999", totalCostMinor: 0 }]);
    await postIngredientReceipt(db.prisma, manager, { receiptId: first.id, requestId: makeId() });
    const tooMuch = await draft([
      { ingredientId: flour.id, quantity: "0.001", totalCostMinor: 1 },
      { ingredientId: eggs.id, quantity: "3", totalCostMinor: 1200 },
    ]);
    await expect(postIngredientReceipt(db.prisma, manager, { receiptId: tooMuch.id, requestId: makeId() }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await assertVirgin(eggs.id);
    expect(await reconcileIngredient(db.prisma, manager, { ingredientId: flour.id })).toMatchObject({
      reconciled: true, ingredient: { quantity: "999999999999999.999", totalValueMinor: "0" },
    });
  });

  it("flags source line drift even when lots, ledger and aggregate still agree", async () => {
    const flour = await ingredient();
    const receipt = await draft([{ ingredientId: flour.id, quantity: "1.25", totalCostMinor: 250 }]);
    await postIngredientReceipt(db.prisma, manager, { receiptId: receipt.id, requestId: makeId() });
    const where = { id: receipt.items[0].id };
    try {
      await db.prisma.ingredientReceiptItem.update({ where, data: { totalCostMinor: 251 } });
      expect((await reconcileIngredient(db.prisma, manager, { ingredientId: flour.id })).reconciled).toBe(false);
    } finally {
      await db.prisma.ingredientReceiptItem.update({ where, data: { totalCostMinor: 250 } });
    }
  });
  it("restricts raw ledger edits, mismatched ingredient links and value without quantity", async () => {
    const flour = await ingredient();
    const eggs = await ingredient("PCS");
    const receipt = await draft([{ ingredientId: flour.id, quantity: "1.25", totalCostMinor: 250 }]);
    const posted = await postIngredientReceipt(db.prisma, manager, { receiptId: receipt.id, requestId: makeId() });
    const lotId = posted.items[0].lotId!;
    await expect(db.pool.query('DELETE FROM "IngredientMovement" WHERE "lotId" = $1', [lotId]))
      .rejects.toMatchObject({ code: "P0001" });
    await expect(db.pool.query('UPDATE "IngredientLot" SET quantity = 0 WHERE id = $1', [lotId]))
      .rejects.toMatchObject({ code: "23514" });
    await expect(db.pool.query('UPDATE "IngredientLot" SET "ingredientId" = $1 WHERE id = $2', [eggs.id, lotId]))
      .rejects.toThrow();
    await expect(db.pool.query('UPDATE "Ingredient" SET quantity = 1.5 WHERE id = $1', [eggs.id]))
      .rejects.toMatchObject({ code: "23514" });
    await assertVirgin(eggs.id);
    expect(await reconcileIngredient(db.prisma, manager, { ingredientId: flour.id })).toMatchObject({
      reconciled: true, ingredient: { quantity: "1.25", totalValueMinor: "250" },
    });
  });

  it("rejects cashier access to the workspace data and receipt operations", async () => {
    const flour = await ingredient();
    const input = draftInput([{ ingredientId: flour.id, quantity: "4", totalCostMinor: 90 }]);
    const receipt = await createIngredientReceiptDraft(db.prisma, manager, input);
    const actions = [
      listIngredients(db.prisma, cashier),
      listIngredientReceipts(db.prisma, cashier),
      reconcileIngredient(db.prisma, cashier, { ingredientId: flour.id }),
      createIngredientReceiptDraft(db.prisma, cashier, input),
      postIngredientReceipt(db.prisma, cashier, { receiptId: receipt.id, requestId: makeId() }),
      cancelIngredientReceipt(db.prisma, cashier, { receiptId: receipt.id }),
    ];
    await Promise.all(actions.map((action) => expect(action).rejects.toMatchObject({ code: "FORBIDDEN" })));
    await assertVirgin(flour.id);
  });
});
