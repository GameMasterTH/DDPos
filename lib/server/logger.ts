type LogLevel = "info" | "warn" | "error";

const REDACTED_KEYS = new Set([
  "password",
  "passwordhash",
  "token",
  "tokenhash",
  "cookie",
  "set-cookie",
  "secret",
  "line_simulation_secret",
  "line_simulation_key",
  "x-line-signature",
  "destination",
  "encryptedid",
  "retrykey",
  "webhookeventid",
  "authorization",
  "database_url",
  "migration_database_url",
  "test_database_url",
  "restore_verify_database_url",
  "pgpassword",
  "bootstrap_manager_password",
]);

function sanitizeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || typeof value !== "object" || value instanceof Date) {
    return value;
  }

  if (seen.has(value)) {
    return "[Circular]";
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, seen));
  }

  const clean: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (REDACTED_KEYS.has(key.toLowerCase())) {
      clean[key] = "[REDACTED]";
    } else {
      clean[key] = sanitizeValue(entry, seen);
    }
  }
  return clean;
}

function sanitizeMetadata(
  meta?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  return sanitizeValue(meta, new WeakSet()) as Record<string, unknown>;
}

export function logEvent(
  level: LogLevel,
  event: string,
  meta?: Record<string, unknown>,
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(meta ? { meta: sanitizeMetadata(meta) } : {}),
  };

  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}
