import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/server/password";

describe("scrypt password hashing", () => {
  it("hashes and verifies a valid password with unique salts", async () => {
    const hashA = await hashPassword("StrongPass123!");
    const hashB = await hashPassword("StrongPass123!");

    expect(hashA).not.toBe(hashB);
    expect(await verifyPassword("StrongPass123!", hashA)).toBe(true);
    expect(await verifyPassword("WrongPass123!", hashA)).toBe(false);
  });

  it("rejects passwords shorter than 8 characters", async () => {
    await expect(hashPassword("short")).rejects.toThrow(/at least 8/i);
  });

  it("returns false for malformed stored hashes", async () => {
    expect(await verifyPassword("StrongPass123!", "not-a-valid-hash")).toBe(
      false,
    );
  });
});
