import "server-only";
import { isLocalTestTarget } from "./test-target";
import { z } from "zod";

const pgUrlSchema = z
  .string()
  .trim()
  .min(1, "DATABASE_URL is required")
  .refine(
    (value) =>
      value.startsWith("postgresql://") || value.startsWith("postgres://"),
    "DATABASE_URL must be a PostgreSQL connection string",
  );

const positiveIntFromEnv = (fallback: number, max: number) =>
  z.preprocess(
    (val) => (val === undefined || val === "" ? fallback : Number(val)),
    z.number().int().positive().max(max),
  );

const serverEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  DATABASE_URL: pgUrlSchema,
  PG_POOL_MAX: positiveIntFromEnv(10, 50),
  PG_IDLE_TIMEOUT_MS: positiveIntFromEnv(30_000, 300_000),
  PG_CONNECTION_TIMEOUT_MS: positiveIntFromEnv(5_000, 60_000),
  PG_STATEMENT_TIMEOUT_MS: positiveIntFromEnv(15_000, 120_000),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedEnv: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (cachedEnv) {
    return cachedEnv;
  }

  const parsed = serverEnvSchema.safeParse({
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL: process.env.DATABASE_URL,
    PG_POOL_MAX: process.env.PG_POOL_MAX,
    PG_IDLE_TIMEOUT_MS: process.env.PG_IDLE_TIMEOUT_MS,
    PG_CONNECTION_TIMEOUT_MS: process.env.PG_CONNECTION_TIMEOUT_MS,
    PG_STATEMENT_TIMEOUT_MS: process.env.PG_STATEMENT_TIMEOUT_MS,
  });

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid server environment configuration: ${issues}`);
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

export function resetServerEnvCacheForTest(): void {
  cachedEnv = null;
}

// Synthetic LINE is only reachable from a local test harness. Never load live credentials.
export function lineSimulation() {
  if (process.env.NODE_ENV !== "test" || process.env.LINE_SIMULATION_ENABLED !== "true"
      || process.env.BAKERY_ORDERS_ENABLED !== "true") return null;
  const url = new URL(getServerEnv().DATABASE_URL);
  const secret = process.env.LINE_SIMULATION_SECRET;
  const key = process.env.LINE_SIMULATION_KEY;
  if (!isLocalTestTarget(url)
      || !secret || secret.length < 32 || !key || !/^[a-f0-9]{64}$/i.test(key) || key === secret) return null;
  return { secret, key: Buffer.from(key, "hex") };
}
