import { afterEach, describe, expect, it, vi } from "vitest";
import { logEvent } from "@/lib/server/logger";

describe("logEvent redaction", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("redacts sensitive camelCase, uppercase, and nested metadata keys", () => {
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    logEvent("info", "test_event", {
      username: "manager",
      passwordHash: "scrypt$secret",
      tokenHash: "abc123",
      DATABASE_URL: "postgresql://user:pass@host/db",
      MIGRATION_DATABASE_URL: "postgresql://mig:pass@host/db",
      nested: {
        authorization: "Bearer xyz",
        cookie: "ddpos_session=raw",
        ok: true,
      },
      items: [{ secret: "hidden", label: "visible" }],
    });

    expect(infoSpy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(infoSpy.mock.calls[0]?.[0])) as {
      meta: Record<string, unknown>;
    };

    expect(parsed.meta.username).toBe("manager");
    expect(parsed.meta.passwordHash).toBe("[REDACTED]");
    expect(parsed.meta.tokenHash).toBe("[REDACTED]");
    expect(parsed.meta.DATABASE_URL).toBe("[REDACTED]");
    expect(parsed.meta.MIGRATION_DATABASE_URL).toBe("[REDACTED]");
    expect(parsed.meta.nested).toEqual({
      authorization: "[REDACTED]",
      cookie: "[REDACTED]",
      ok: true,
    });
    expect(parsed.meta.items).toEqual([
      { secret: "[REDACTED]", label: "visible" },
    ]);
  });

  it("handles circular references without throwing", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const meta: Record<string, unknown> = { ok: false };
    meta.self = meta;

    logEvent("error", "circular_event", meta);

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(errorSpy.mock.calls[0]?.[0])) as {
      meta: Record<string, unknown>;
    };
    expect(parsed.meta.self).toBe("[Circular]");
  });
});
