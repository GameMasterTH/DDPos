import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { AppError } from "@/lib/server/errors";
import { lineSimulation } from "@/lib/server/env";
import { createDraftInTransaction } from "@/modules/orders/service";
import { draftSchema } from "@/modules/orders/schema";
import { open, seal } from "./crypto";
import type { ParsedEvent } from "./schema";
import type { SimulatedLineClient } from "./client";

const day = 86400000;
const systemId = "line-simulation-system";

function simulationKey() {
  const config = lineSimulation();
  if (!config) throw new Error("Simulation disabled");
  return config.key;
}

export async function receiveEvents(db: PrismaClient, events: ParsedEvent[]) {
  const key = simulationKey();
  if (!events.length) return;
  await db.lineEvent.createMany({
    skipDuplicates: true,
    data: events.map(({ eventId, ...order }) => ({
      eventId, payload: seal(JSON.stringify(order), "event:" + eventId, key),
    })).sort((a, b) => a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0),
  });
}

// A crash rolls this operation back to PENDING, including its audit and route.
export async function processNextEvent(db: PrismaClient) {
  const key = simulationKey();
  return db.$transaction(async tx => {
    const [event] = await tx.$queryRaw<{eventId:string; payload:string}[]>`
      SELECT "eventId", payload FROM "LineEvent"
      WHERE status='PENDING' AND "receivedAt" > now() - interval '30 days'
      ORDER BY "receivedAt", "eventId" LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (!event) return null;
    const where = { eventId: event.eventId };
    let data: Omit<ParsedEvent, "eventId">;
    try { data = JSON.parse(open(event.payload, "event:" + event.eventId, key)); }
    catch { return tx.lineEvent.update({ where, data: { status: "REJECTED", payload: null } }); }
    const products = await tx.product.findMany({
      where: { sku: { in: data.items.map(i => i.sku) }, active: true }, select: { id: true, sku: true },
    });
    const reject = () => tx.lineEvent.update({ where, data: { status: "REJECTED", payload: null } });
    if (products.length !== data.items.length || Date.parse(data.pickupAt) <= Date.now()) return reject();
    const requestId = randomUUID();
    const input = draftSchema.parse({
      requestId, pickupAt: data.pickupAt, items: data.items.map(({ sku, qty }) =>
        ({ productId: products.find(p => p.sku === sku)!.id, qty })),
    });
    await tx.user.upsert({ where: { id: systemId }, update: {}, create: {
      id: systemId, username: systemId, active: false, passwordHash: "DISABLED", role: "CASHIER",
    } });
    const result = await createDraftInTransaction(tx, input, systemId, "LINE",
      new Map(products.map(p => [p.id, p.sku]))).catch(error => {
        if (error instanceof AppError && ["CONFLICT", "VALIDATION_ERROR"].includes(error.code)) return null;
        throw error;
      });
    if (!result) return reject();
    const { orderId } = result;
    await tx.lineRoute.create({ data: { orderId, encryptedId: seal(data.destination, "order:" + orderId, key) } });
    await tx.auditLog.create({ data: {
      entityType: "Order", entityId: orderId, action: "ORDER_CREATED", actorId: systemId,
      metadata: { channel: "LINE", revision: result.revision },
    } });
    return tx.lineEvent.update({ where, data: { orderId, status: "DRAFTED", payload: null } });
  });
}

// Commit the key and first attempt before calling the mock provider. A lease survives a worker restart.
export async function deliverNextNotice(db: PrismaClient, client: SimulatedLineClient, clock: () => Date = () => new Date()) {
  const now = clock();
  const key = simulationKey();
  const notice = await db.$transaction(async tx => {
    const [due] = await tx.$queryRaw<{orderId:string}[]>`
      SELECT "orderId" FROM "LineNotice" WHERE status IN ('PENDING','SENDING') AND "nextAttemptAt" <= ${now}
        AND EXISTS (SELECT 1 FROM "Order" o WHERE o.id="LineNotice"."orderId" AND o.status <> 'CONFIRMED')
      ORDER BY "nextAttemptAt", "orderId" LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (!due) return null;
    const where = { orderId: due.orderId };
    const row = await tx.lineNotice.findUniqueOrThrow({ where });
    if (+now - +row.createdAt >= 30 * day || (row.firstAttemptAt && +now - +row.firstAttemptAt >= day)) {
      await tx.lineNotice.update({ where, data: { status: "FAILED" } });
      return null;
    }
    return tx.lineNotice.update({ where, data: {
      attempts: { increment: 1 }, status: "SENDING", firstAttemptAt: row.firstAttemptAt ?? now,
      nextAttemptAt: new Date(+now + 60000),
    } });
  });
  if (!notice) return null;
  const { orderId, retryKey, attempts } = notice;
  return db.$transaction(async tx => {
    // Serialize against cancellation, re-quote and collection. Only the local mock is allowed here.
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${orderId} FOR UPDATE`;
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { lineRoute: true } });
    const where = { orderId, attempts, status: "SENDING" };
    await tx.$queryRaw`SELECT "orderId" FROM "LineNotice" WHERE "orderId"=${orderId} FOR UPDATE`;
    if (!await tx.lineNotice.findFirst({ where })) return null;
    const current = clock();
    if (+current - +notice.firstAttemptAt! >= day || +current - +notice.createdAt >= 30 * day) {
      await tx.lineNotice.updateMany({ where, data: { status: "FAILED" } });
      return "FAILED";
    }
    if (current >= notice.nextAttemptAt) return null;
    let status = "FAILED";
    if (order.status === "READY" && order.lineRoute && order.channel === "LINE") {
      let destination: string;
      try { destination = open(order.lineRoute.encryptedId, "order:" + orderId, key); }
      catch {
        await tx.lineNotice.updateMany({ where, data: { status: "FAILED" } });
        return "FAILED";
      }
      const response = await client.push({ destination, retryKey, orderNo: order.orderNo });
      status = response === "RETRY" ? "PENDING" : response;
    } else if (order.status === "CONFIRMED") status = "PENDING";
    await tx.lineNotice.updateMany({ where, data: {
      status, nextAttemptAt: new Date(+now + Math.min(3600000, 1000 * 2 ** Math.min(12, attempts))),
    } });
    return status;
  });
}

export async function purgeLineData(db: PrismaClient, now = new Date()) {
  simulationKey();
  const cutoff = new Date(+now - 30 * day);
  return db.$transaction(async tx => {
    const routes = await tx.lineRoute.deleteMany({ where: { order: {
      status: { in: ["CANCELLED","COMPLETED"] }, updatedAt: { lte: new Date(+now - 7 * day) },
    } } });
    const notices = await tx.lineNotice.deleteMany({ where: { createdAt: { lte: cutoff } } });
    const events = await tx.lineEvent.deleteMany({ where: { receivedAt: { lte: cutoff } } });
    return { routes: routes.count, notices: notices.count, events: events.count };
  });
}

// Explicit bounded tick for the test harness. No public worker endpoint or background scheduler.
export async function runSimulationTick(db: PrismaClient, provider: SimulatedLineClient) {
  const purged = await purgeLineData(db);
  let processed = 0;
  let attempts = 0;
  while (processed < 10 && await processNextEvent(db)) processed++;
  while (attempts < 10 && await deliverNextNotice(db, provider)) attempts++;
  return { purged, processed, attempts };
}
