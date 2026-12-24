import { expect, it } from "vitest";
import { migrationTarget } from "../../prisma/migration-target";

const test = "postgresql://fixture@127.0.0.1:57429/ddpos_test";
const env = { DATABASE_URL: test, TEST_DATABASE_URL: test, MIGRATION_DATABASE_URL: test };

it.each([test.replace("ddpos_test", "ddpos_dev"), test.replace("57429", "5432"),
  test.replace("fixture", "other"), test.replace("127.0.0.1", "localhost"),
  test + "?schema=other", test + "?host=other"])("rejects a mismatched isolated Prisma target %s", url => {
  expect(() => migrationTarget({ ...env, MIGRATION_DATABASE_URL: url })).toThrow(/targets differ/);
  expect(() => migrationTarget({ ...env, TEST_DATABASE_URL: url })).toThrow(/targets differ/);
});

it("accepts matching test targets and preserves separate migrator roles outside tests", () => {
  expect(migrationTarget(env)).toBe(test);
  expect(migrationTarget({ ...env, MIGRATION_DATABASE_URL: undefined })).toBe(test);
  const local = "postgresql://local@localhost/example";
  const migrator = local.replace("local@", "migrator@");
  expect(migrationTarget({ ...env, DATABASE_URL: local, MIGRATION_DATABASE_URL: migrator })).toBe(migrator);
});
