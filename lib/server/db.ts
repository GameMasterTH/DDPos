import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { PrismaClient } from "@/generated/prisma/client";
import { getServerEnv } from "./env";
import { logEvent } from "./logger";

type GlobalPrisma = {
  prisma?: PrismaClient;
  prismaConstructor?: typeof PrismaClient;
  pgPool?: Pool;
};

const globalForPrisma = globalThis as unknown as GlobalPrisma;

function createPool(): Pool {
  const env = getServerEnv();
  return new Pool({
    connectionString: env.DATABASE_URL,
    max: env.PG_POOL_MAX,
    idleTimeoutMillis: env.PG_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: env.PG_CONNECTION_TIMEOUT_MS,
    statement_timeout: env.PG_STATEMENT_TIMEOUT_MS,
  });
}

export function getDb(): PrismaClient {
  const cached = globalForPrisma.prisma;
  // Regenerating the client can leave previous model definitions in the dev process.
  const clientChanged = process.env.NODE_ENV === "development" && globalForPrisma.prismaConstructor !== PrismaClient;
  if (cached && !clientChanged) return cached;

  const pool = globalForPrisma.pgPool ?? createPool();
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  globalForPrisma.prisma = prisma;
  globalForPrisma.prismaConstructor = PrismaClient;
  globalForPrisma.pgPool = pool;

  if (cached) {
    void cached.$disconnect().catch(() => logEvent("warn", "prisma_dev_client_disconnect_failed"));
  }
  return prisma;
}

export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const client = getDb();
    return Reflect.get(client, prop, receiver);
  },
});
