import { execFileSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync } from "node:fs";
import { createServer, request, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/line/webhook/route";
import { resetServerEnvCacheForTest } from "@/lib/server/env";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/db", () => ({
  getDb: () => new Proxy({}, {
    get: () => { throw new Error("Empty webhook verification must never access the database."); },
  }),
}));

const host = "127.0.0.1";
const path = "/api/line/webhook";
const emptyWebhook = '{"destination":"SIM-BOT","events":[]}';

describe("synthetic LINE HTTPS ingress", () => {
  const secret = randomBytes(32).toString("hex");
  let certificate: Buffer;
  let server: Server | undefined;
  let certDir: string | undefined;
  let port: number;
  const dispatch = vi.fn(POST);

  beforeAll(async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("LINE_SIMULATION_ENABLED", "true");
    vi.stubEnv("BAKERY_ORDERS_ENABLED", "true");
    vi.stubEnv("LINE_SIMULATION_SECRET", secret);
    vi.stubEnv("LINE_SIMULATION_KEY", randomBytes(32).toString("hex"));
    vi.stubEnv("DATABASE_URL", "postgresql://127.0.0.1:1/ddpos_test");
    resetServerEnvCacheForTest();

    certDir = mkdtempSync(join(tmpdir(), "ddpos-line-ingress-"));
    const windowsOpenSsl = "C:/Program Files/Git/usr/bin/openssl.exe";
    const openssl = process.platform === "win32" && existsSync(windowsOpenSsl) ? windowsOpenSsl : "openssl";
    execFileSync(openssl, [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "1",
      "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
      "-keyout", "key.pem", "-out", "cert.pem",
    ], { cwd: certDir, stdio: "pipe", timeout: 5000 });

    certificate = readFileSync(join(certDir, "cert.pem"));
    const key = readFileSync(join(certDir, "key.pem"));
    server = createServer({ key, cert: certificate }, (incoming, outgoing) => {
      // Match the original request target before URL normalization.
      if (incoming.url !== path || incoming.method !== "POST") {
        incoming.resume();
        outgoing.writeHead(404).end();
        return;
      }
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.once("end", async () => {
        try {
          const headers = new Headers();
          for (let i = 0; i < incoming.rawHeaders.length; i += 2) {
            headers.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
          }
          const result = await dispatch(new Request("https://" + host + path, {
            method: "POST", headers, body: new Uint8Array(Buffer.concat(chunks)),
          }));
          outgoing.writeHead(result.status).end();
        } catch {
          outgoing.writeHead(500).end();
        }
      });
    });
    const listener = server;
    await new Promise<void>((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(0, host, resolve);
    });
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    resetServerEnvCacheForTest();
    if (server?.listening) await new Promise<void>((resolve, reject) => {
      server!.close(error => error ? reject(error) : resolve());
    });
    if (certDir) {
      for (const name of ["key.pem", "cert.pem"]) {
        const file = join(certDir, name);
        if (existsSync(file)) unlinkSync(file);
      }
      rmdirSync(certDir);
    }
  });

  function send(method: string, target: string, body = emptyWebhook, signature?: string) {
    return new Promise<number>((resolve, reject) => {
      const signed = signature ?? createHmac("sha256", secret).update(body).digest("base64");
      const outgoing = request({
        host, port, method, path: target, ca: certificate, agent: false,
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          "x-line-signature": signed,
        },
      }, (response) => {
        response.resume();
        response.once("end", () => resolve(response.statusCode ?? 0));
        response.once("error", reject);
      });
      outgoing.once("error", reject);
      outgoing.setTimeout(3000, () => outgoing.destroy(new Error("Loopback HTTPS request timed out")));
      outgoing.end(body);
    });
  }

  it("delivers a signed verification request only to the webhook handler", async () => {
    dispatch.mockClear();
    await expect(send("POST", path)).resolves.toBe(200);
    expect(dispatch).toHaveBeenCalledTimes(1);

    const blocked = [
      ["POST", "/pos"], ["POST", "/dashboard"], ["POST", "/api/health"],
      ["GET", "/pos"], ["GET", "/dashboard"], ["GET", "/api/health"],
      ["GET", path], ["HEAD", path], ["PUT", path],
      ["POST", "/api/line/./webhook"], ["POST", "/api/line/%2e/webhook"],
      ["POST", "/api/line/other/../webhook"], ["POST", path + "/"],
      ["POST", path + "?verify=1"],
    ];
    for (const [method, target] of blocked) {
      expect(await send(method, target), method + " " + target).toBe(404);
    }
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid signature, a signed malformed body, and a disabled simulation", async () => {
    await expect(send("POST", path, emptyWebhook, "invalid")).resolves.toBe(401);
    await expect(send("POST", path, '{"destination":')).resolves.toBe(400);
    vi.stubEnv("LINE_SIMULATION_ENABLED", "false");
    try {
      await expect(send("POST", path)).resolves.toBe(404);
    } finally {
      vi.stubEnv("LINE_SIMULATION_ENABLED", "true");
    }
  });
});
