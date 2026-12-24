import { describe, expect, it } from "vitest";
import { testDatabaseUrl, verifyIdentity } from "../database-target";

const base = "postgresql://bakery_test@127.0.0.1:57429/ddpos_test";
const identity = { name: "ddpos_test", role: "bakery_test", host: "127.0.0.1", port: 57429 };
describe("destructive test target", () => {
  it.each(["", "?schema=public"])("accepts the local test target %s", suffix => {
    expect(() => verifyIdentity(testDatabaseUrl(base + suffix), identity, false)).not.toThrow();
  });
  it.each([undefined, "invalid", base.replace("ddpos_test", "ddpos_dev"), base.replace("127.0.0.1", "example.org"),
    base + "?host=other", base + "?schema=private", base + "?schema=public&port=5432",
    base + "?schema=public&schema=public", base + "#fragment", base.replace("bakery_test@", "")])("refuses unsafe URLs %s", url => {
    expect(() => testDatabaseUrl(url)).toThrow();
  });
  it.each([{ name: "ddpos_dev" }, { role: "other" }, { port: 5432 }, { host: "172.17.0.3" }])("checks the connected server %j", change => {
    expect(() => verifyIdentity(testDatabaseUrl(base), { ...identity, ...change }, false)).toThrow();
  });
  it("limits Docker bridge support to the pinned Actions service", () => {
    const ci = testDatabaseUrl("postgresql://ddpos_ci@127.0.0.1:5432/ddpos_test?schema=public");
    const service = { ...identity, role: "ddpos_ci", host: "172.18.0.2", port: 5432 };
    expect(() => verifyIdentity(ci, service, true)).not.toThrow();
    expect(() => verifyIdentity(ci, service, false)).toThrow();
    expect(() => verifyIdentity(ci, { ...service, host: "203.0.113.1" }, true)).toThrow();
  });
});
