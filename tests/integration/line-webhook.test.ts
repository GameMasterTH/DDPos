import "dotenv/config";
import { randomBytes, randomUUID, createHmac } from "node:crypto";
import { describe, it, beforeEach, afterAll, vi, expect } from "vitest";
import { POST } from "@/app/api/line/webhook/route";
import { authenticateCredentials, type AuthUser } from "@/lib/server/session";
import { hasPermission } from "@/lib/server/authorization";
import { SimulatedLineClient } from "@/modules/line/client";
import { processNextEvent, deliverNextNotice, purgeLineData, runSimulationTick } from "@/modules/line/service";
import { cancelOrder, confirmOrder, readyOrder } from "@/modules/orders/service";
import { createProduct } from "@/modules/products/service";
import { createCliDb } from "../../prisma/cli-db";
import { createCategoryFixture } from "./fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db", () => ({ getDb: () => db.prisma }));

const url = new URL(process.env.TEST_DATABASE_URL!);
const db = createCliDb(url.href);
const { prisma } = db;
const day = 86400000;
const secret = randomBytes(32).toString("hex");
const route = "SIM-fakeDestination";
const command = "ORDER 2099-02-01 15:40 CAKE*2";
function event(id: string, age = 1000, text = command) {
  return { webhookEventId: "SIM-" + id, type: "message", timestamp: Date.now() - age,
    source: { type: "user", userId: route }, message: { type: "text", text } };
}
function send(events: unknown[], valid = true) {
  const body = JSON.stringify({ destination: "SIM-BOT", events });
  const signature = createHmac("sha256", secret).update(body).digest("base64");
  return POST(new Request("https://localhost/api/line/webhook", {
    method: "POST", headers: { "content-type": "application/json", "x-line-signature": signature },
    body: valid ? body : body + " ",
  })).then(r => r.status);
}

describe("synthetic LINE", () => {
  let manager: AuthUser;
  beforeEach(async () => {
    vi.stubEnv("DATABASE_URL", url.href);
    vi.stubEnv("BAKERY_ORDERS_ENABLED", "true");
    vi.stubEnv("LINE_SIMULATION_ENABLED", "true");
    vi.stubEnv("LINE_SIMULATION_SECRET", secret);
    vi.stubEnv("LINE_SIMULATION_KEY", randomBytes(32).toString("hex"));
    await prisma.$executeRaw`TRUNCATE "User","Category","Product","Supplier","Promotion","Ingredient" CASCADE`;
    manager = await prisma.user.create({ data: { username: "line-manager", passwordHash: "unused", role: "MANAGER" } });
    await createProduct(prisma, manager, {
      categoryId: await createCategoryFixture(prisma, "Bakery"), sku: "CAKE", name: "Cake", priceMinor: 100, openingStock: 10,
    });
  });
  afterAll(async () => { vi.unstubAllEnvs(); await db.close(); });

  async function ready() {
    expect(await send([event("one")])).toBe(200);
    const draft = await processNextEvent(prisma);
    const orderId = draft!.orderId!;
    const confirmed = await confirmOrder(prisma, manager, { orderId, revision: 1, requestId: randomUUID() });
    return readyOrder(prisma, manager, { orderId, revision: confirmed.revision, requestId: randomUUID() });
  }

  it("rejects changed bytes and ignores unsupported messages without retaining raw text", async () => {
    expect(await send([event("bad")], false)).toBe(401);
    expect(await send([event("unexpected", 0, "hello")])).toBe(200);
    expect(await prisma.lineEvent.count()).toBe(0);
    expect(await send([event("unknown", 0, "ORDER 2099-01-01 12:30 MISSING*1")])).toBe(200);
    expect(await processNextEvent(prisma)).toMatchObject({ status: "REJECTED", payload: null });
    expect(await prisma.lineRoute.count()).toBe(0);
    vi.stubEnv("LINE_SIMULATION_ENABLED", "false");
    expect(await send([event("off")])).toBe(404);
  });

  it("deduplicates concurrently and recovers queued events out of order on a fresh connection", async () => {
    expect(await Promise.all([send([event("later")]), send([event("later"), event("earlier", 60000)])])).toEqual([200,200]);
    const inbox = await prisma.lineEvent.findMany();
    expect(inbox).toHaveLength(2);
    expect(JSON.stringify(inbox)).not.toContain(command);
    expect(JSON.stringify(inbox)).not.toContain(route);
    expect(await prisma.order.count()).toBe(0);
    const fresh = createCliDb(url.href);
    try { await Promise.all([processNextEvent(fresh.prisma), processNextEvent(prisma)]); }
    finally { await fresh.close(); }
    await send([event("later")]);
    expect(await processNextEvent(prisma)).toBeNull();
    expect(await prisma.order.count({ where: { channel: "LINE", status: "PENDING",
      pickupAt: new Date("2099-02-01T08:40Z") } })).toBe(2);
    expect(await prisma.lineEvent.count({ where: { status: "DRAFTED", payload: null } })).toBe(2);
    expect(await prisma.stockReservation.count()).toBe(0);
    expect(await prisma.payment.count()).toBe(0);
    const system = await prisma.user.findUniqueOrThrow({ where: { id: "line-simulation-system" } });
    expect(await authenticateCredentials(prisma, system.username, "DISABLED")).toBeNull();
    expect(hasPermission(system, "orders:manage")).toBe(false);
    await expect(prisma.user.update({ where: { id: system.id }, data: { active: true } })).rejects.toThrow();
    const audit = await prisma.auditLog.findMany({ where: { actorId: system.id } });
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).not.toContain(route);
    expect(JSON.stringify(await prisma.lineRoute.findMany())).not.toContain(route);
    expect(await purgeLineData(prisma, new Date(Date.now() + 31 * day))).toEqual({ routes: 0, notices: 0, events: 2 });
  });

  it("queues once across renewed READY, recovers timeout with the original key and expires closed routes", async () => {
    const first = await ready();
    const { orderId } = first;
    const provider = new SimulatedLineClient({ timeoutAfterAcceptance: 1 });
    const now = Date.now() + 1000;
    const results = await Promise.all([1,2].map(() => deliverNextNotice(prisma, provider, () => new Date(now))));
    expect(results.sort()).toEqual(["PENDING", null]);
    const sent = await prisma.lineNotice.findUniqueOrThrow({ where: { orderId } });
    const restarted = new SimulatedLineClient({ provider: provider.provider });
    expect(await deliverNextNotice(prisma, restarted, () => new Date(now + 3000))).toBe("ACCEPTED");
    await prisma.order.update({ where: { id: orderId }, data: { quoteExpiresAt: new Date(0) } });
    const confirmed = await confirmOrder(prisma, manager, { orderId, revision: first.revision, requestId: randomUUID() });
    const second = await readyOrder(prisma, manager, { orderId, revision: confirmed.revision, requestId: randomUUID() });
    expect(await prisma.lineNotice.findMany()).toMatchObject([{ retryKey: sent.retryKey, attempts: 2, status: "ACCEPTED" }]);
    expect(provider.acceptedCount).toBe(1);
    await cancelOrder(prisma, manager, { orderId, revision: second.revision, requestId: randomUUID() });
    const closed = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect((await purgeLineData(prisma, new Date(+closed.updatedAt + 7 * day - 1))).routes).toBe(0);
    expect((await purgeLineData(prisma, new Date(+closed.updatedAt + 7 * day))).routes).toBe(1);
    expect(await purgeLineData(prisma, new Date(now + 31 * day))).toEqual({ routes: 0, notices: 1, events: 1 });
  });

  it("does not let an unreadable inbox record block subsequent drafts", async () => {
    await send([event("bad"),event("good")]);
    await prisma.lineEvent.update({ where: { eventId: "SIM-bad" }, data: { payload: "broken" } });
    expect(await processNextEvent(prisma)).toMatchObject({ status: "REJECTED", payload: null });
    expect(await processNextEvent(prisma)).toMatchObject({ status: "DRAFTED" });
  });

  it("defers during requote and checks the retry deadline again after a worker pause", async () => {
    const { orderId, revision } = await ready();
    const provider = new SimulatedLineClient();
    await prisma.order.update({ where: { id: orderId }, data: { quoteExpiresAt: new Date(0) } });
    const changed = await confirmOrder(prisma, manager, { orderId, revision, requestId: randomUUID() });
    const now = Date.now() + day * 2;
    expect(await deliverNextNotice(prisma, provider, () => new Date(now))).toBeNull();
    expect(await prisma.lineNotice.findFirst()).toMatchObject({ attempts: 0, firstAttemptAt: null });
    await readyOrder(prisma, manager, { orderId, revision: changed.revision, requestId: randomUUID() });
    let calls = 0;
    expect(await deliverNextNotice(prisma, provider, () => new Date(now + day * calls++))).toBe("FAILED");
    expect(provider.acceptedCount).toBe(0);
  });

  it("bounds a tick, resumes after disablement and never sends after cancellation", async () => {
    const { orderId, revision } = await ready();
    await cancelOrder(prisma, manager, { orderId, revision, requestId: randomUUID() });
    const provider = new SimulatedLineClient();
    await send(Array.from({ length: 11 }, (_, i) => event("tick-" + i)));
    vi.stubEnv("LINE_SIMULATION_ENABLED", "false");
    await expect(runSimulationTick(prisma, provider)).rejects.toThrow(/disabled/);
    expect(await prisma.lineEvent.count({ where: { status: "PENDING" } })).toBe(11);
    vi.stubEnv("LINE_SIMULATION_ENABLED", "true");
    expect(await runSimulationTick(prisma, provider)).toMatchObject({ processed: 10, attempts: 1 });
    expect(await runSimulationTick(prisma, provider)).toMatchObject({ processed: 1, attempts: 0 });
    expect(await prisma.lineNotice.findFirst()).toMatchObject({ status: "FAILED" });
    expect(provider.acceptedCount).toBe(0);
  });

  it("recovers abandoned leases and stops before the retry key expires", async () => {
    const { orderId } = await ready();
    const provider = new SimulatedLineClient({ transientFailures: 1 });
    const start = Date.now() + 1000;
    await prisma.lineNotice.update({ where: { orderId }, data: {
      status: "SENDING", firstAttemptAt: new Date(start), attempts: 1, nextAttemptAt: new Date(start + 60000),
    } });
    expect(await deliverNextNotice(prisma, provider, () => new Date(start))).toBeNull();
    expect(await deliverNextNotice(prisma, provider, () => new Date(start + 60000))).toBe("PENDING");
    await deliverNextNotice(prisma, provider, () => new Date(start + day));
    expect(await prisma.lineNotice.findFirst()).toMatchObject({ status: "FAILED", attempts: 2 });
    expect(provider.acceptedCount).toBe(0);
  });
});
