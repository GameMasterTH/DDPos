import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SimulatedLineClient, type Push } from "@/modules/line/client";

function notice(): Push {
  return { destination: "SIM-pickup-1", orderNo: "B-000000000001", retryKey: randomUUID() };
}

describe("simulated LINE push", () => {
  it("recovers a timeout after provider acceptance without a second submission", async () => {
    const client = new SimulatedLineClient({ timeoutAfterAcceptance: 1, monthlyQuota: 1 });
    const input = notice();
    await expect(client.push(input)).resolves.toBe("RETRY");
    expect(client.acceptedCount).toBe(1);
    await expect(Promise.all([client.push(input), client.push(input)]))
      .resolves.toEqual(["ACCEPTED", "ACCEPTED"]);
    expect(client.acceptedCount).toBe(1);
    await expect(client.push(notice())).resolves.toBe("FAILED");
  });

  it("retries transient provider errors before accepting the first submission", async () => {
    const input = notice();
    const client = new SimulatedLineClient({ transientFailures: 2 });
    await expect(client.push(input)).resolves.toBe("RETRY");
    await expect(client.push(input)).resolves.toBe("RETRY");
    expect(client.acceptedCount).toBe(0);
    await expect(client.push(input)).resolves.toBe("ACCEPTED");
    expect(client.acceptedCount).toBe(1);
  });

  it("rejects non-synthetic destinations, malformed keys, invalid tokens and rejected pushes", async () => {
    const input = notice();
    const client = new SimulatedLineClient();
    await expect(client.push({ ...input, destination: "U00000000000000000000000000000000" }))
      .resolves.toBe("FAILED");
    await expect(client.push({ ...input, retryKey: "invalid-key" })).resolves.toBe("FAILED");
    expect(client.acceptedCount).toBe(0);

    for (const options of [{ tokenValid: false }, { reject: true }]) {
      const blocked = new SimulatedLineClient(options);
      await expect(blocked.push(input)).resolves.toBe("FAILED");
      expect(blocked.acceptedCount).toBe(0);
    }
  });

  it("resets simulated monthly quota while preserving unexpired accepted retry keys", async () => {
    let now = new Date("2026-10-31T23:59:00Z");
    const client = new SimulatedLineClient({ monthlyQuota: 1, now: () => now });
    const first = notice();
    await expect(client.push(first)).resolves.toBe("ACCEPTED");
    await expect(client.push(notice())).resolves.toBe("FAILED");

    now = new Date("2026-11-01T00:00:00Z");
    await expect(client.push(first)).resolves.toBe("ACCEPTED");
    expect(client.acceptedCount).toBe(1);
    await expect(client.push(notice())).resolves.toBe("ACCEPTED");
    expect(client.acceptedCount).toBe(2);
  });

  it("models the provider retry-key window as 24 hours from acceptance", async () => {
    let now = new Date("2026-10-02T00:00:00Z");
    const client = new SimulatedLineClient({ now: () => now });
    const input = notice();
    await expect(client.push(input)).resolves.toBe("ACCEPTED");

    now = new Date("2026-10-02T23:59:59.999Z");
    await expect(client.push(input)).resolves.toBe("ACCEPTED");
    expect(client.acceptedCount).toBe(1);

    now = new Date("2026-10-03T00:00:00Z");
    await expect(client.push(input)).resolves.toBe("ACCEPTED");
    expect(client.acceptedCount).toBe(2);
  });
});
