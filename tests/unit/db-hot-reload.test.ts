// @vitest-environment node
import { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { getDb } from "@/lib/server/db";

vi.mock("server-only", () => ({}));

it("replaces a stale Prisma client in development and keeps its PostgreSQL pool", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const cache = globalThis as unknown as { prisma?: { $disconnect: () => Promise<void> }; prismaConstructor?: unknown; pgPool?: Pool };
  const pool = new Pool();
  const staleClient = { $disconnect: vi.fn().mockResolvedValue(undefined) };
  cache.prisma = staleClient;
  cache.pgPool = pool;

  try {
    const client = getDb();
    expect(client).not.toBe(staleClient);
    expect(cache.pgPool).toBe(pool);
    expect(getDb()).toBe(client);
    expect(staleClient.$disconnect).toHaveBeenCalledOnce();
  } finally {
    await cache.prisma?.$disconnect();
    await pool.end();
    delete cache.prisma;
    delete cache.prismaConstructor;
    delete cache.pgPool;
    vi.unstubAllEnvs();
  }
});
