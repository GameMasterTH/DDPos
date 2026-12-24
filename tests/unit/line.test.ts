import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseEvents } from "@/modules/line/schema";
import { verifySignature } from "@/modules/line/signature";

const now = new Date("2027-01-02T16:59:59.000Z");
const validOrder = "ORDER 2027-01-03 00:00 CAKE-01*2,ขนม*1";
const fakeSecret = "simulated-unit-test-secret";
const event = (order = validOrder) => ({
  type: "message",
  webhookEventId: "SIM-event_1",
  timestamp: now.getTime(),
  source: { type: "user", userId: "SIM-user_1" },
  message: { type: "text", text: order },
});
const payload = (events: unknown[], destination = "SIM-BOT") =>
  Buffer.from(JSON.stringify({ destination, events }));
const sign = (body: Uint8Array) => createHmac("sha256", fakeSecret).update(body).digest("base64");

describe("synthetic LINE webhook signature", () => {
  it("verifies the signed bytes of a UTF-8 envelope and rejects reserialization or mutation", () => {
    const body = payload([event()]);
    const signature = sign(body);
    expect(verifySignature(body, signature, fakeSecret)).toBe(true);
    const withWhitespace = Buffer.from(JSON.stringify(JSON.parse(body.toString("utf8")), null, 2));
    expect(verifySignature(withWhitespace, signature, fakeSecret)).toBe(false);
    expect(verifySignature(payload([event(validOrder.replace("CAKE", "TART"))]), signature, fakeSecret)).toBe(false);
    expect(verifySignature(body, signature, "another-test-secret")).toBe(false);
    expect(verifySignature(body, signature, "")).toBe(false);
  });

  it("rejects absent or malformed encoded signatures", () => {
    const body = payload([]);
    const signature = sign(body);
    for (const rejected of [null, "", signature + "\n", signature.slice(0, -1), "!" + signature.slice(1)]) {
      expect(verifySignature(body, rejected, fakeSecret)).toBe(false);
    }
    const first = signature[0] === "A" ? "B" : "A";
    expect(verifySignature(body, first + signature.slice(1), fakeSecret)).toBe(false);
  });
});

describe("synthetic LINE order parsing", () => {
  it("converts tomorrow at Bangkok midnight into an exact UTC instant and retains only parsed fields", () => {
    const candidate = {
      ...event(),
      replyToken: "SIM-unused-reply",
      deliveryContext: { isRedelivery: true },
      message: { ...event().message, id: "SIM-unused-message" },
    };
    expect(parseEvents(payload([candidate]), now)).toEqual([{
      eventId: "SIM-event_1", destination: "SIM-user_1", pickupAt: "2027-01-02T17:00:00.000Z",
      items: [{ sku: "CAKE-01", qty: 2 }, { sku: "ขนม", qty: 1 }],
    }]);
  });

  it("accepts an empty event batch and rejects malformed or non-synthetic envelopes", () => {
    expect(parseEvents(payload([]), now)).toEqual([]);
    for (const body of [
      Buffer.from("{broken"), Buffer.from([255]), Buffer.from("null"), Buffer.from("[]"),
      Buffer.from('{"destination":"SIM-BOT","events":{}}'), payload([], "SIM-OTHER"),
      payload(Array(101).fill(null)),
    ]) {
      expect(() => parseEvents(body, now)).toThrow("Invalid synthetic LINE webhook envelope.");
    }
  });

  it("ignores unsupported, stale and non-synthetic events without disrupting the accepted event", () => {
    const candidate = event();
    const stale = now.getTime() - 30 * 24 * 60 * 60 * 1000;
    const results = parseEvents(payload([
      null,
      { ...candidate, type: "follow" },
      { ...candidate, mode: "standby" },
      { ...candidate, timestamp: stale },
      { ...candidate, timestamp: now.getTime() + 1 },
      { ...candidate, webhookEventId: "external_event_1" },
      { ...candidate, webhookEventId: "SIM-event_1\n" },
      { ...candidate, source: { type: "user", userId: "external_user_1" } },
      { ...candidate, source: { type: "group", userId: "SIM-group" } },
      { ...candidate, message: { type: "sticker", text: validOrder } },
      candidate,
    ]), now);
    expect(results.map(result => result.eventId)).toEqual(["SIM-event_1"]);
  });

  it.each([
    "ORDER 2027-02-30 10:00 CAKE*1",
    "ORDER 2027-04-31 10:00 CAKE*1",
    "ORDER 2027-01-03 24:00 CAKE*1",
    "ORDER 2027-01-03 00:60 CAKE*1",
    "ORDER 2027-01-02 23:59 CAKE*1",
    "ORDER 2027-01-03 00:00 CAKE*0",
    "ORDER 2027-01-03 00:00 CAKE*01",
    "ORDER 2027-01-03 00:00 CAKE*10001",
    "ORDER 2027-01-03 00:00 CAKE*1.5",
    "ORDER 2027-01-03 00:00 CAKE*1,CAKE*2",
    "ORDER 2027-01-03 00:00 CAKE*1,",
    "ORDER 2027-01-03 00:00 CAKE*1\n",
    "ORDER 2027-01-03 00:00 CAKE*1 extra-text",
    "order 2027-01-03 00:00 CAKE*1",
    "ORDER 2027-01-03 00:00 " + "A".repeat(65) + "*1",
    "ORDER 2027-01-03 00:00 " + Array.from({ length: 101 }, (_, i) => "SKU-" + i + "*1").join(","),
  ])("rejects an invalid order command (%#)", (order) => {
    expect(parseEvents(payload([event(order)]), now)).toEqual([]);
  });

  it("accepts 100 unique items with a 64 character SKU and quantity of 10000", () => {
    const sku = "A".repeat(64);
    const items = [sku + "*10000", ...Array.from({ length: 99 }, (_, i) => "SKU-" + i + "*1")];
    const results = parseEvents(payload([event("ORDER 2027-01-03 00:00 " + items.join(","))]), now);
    expect(results[0].items).toHaveLength(100);
    expect(results[0].items[0]).toEqual({ sku, qty: 10_000 });
  });
});
