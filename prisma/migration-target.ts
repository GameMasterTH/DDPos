// Prisma CLI prefers MIGRATION_DATABASE_URL. Never let a test DATABASE_URL
// silently inherit a developer or production migration target from dotenv.
export function migrationTarget(env: Record<string, string | undefined>) {
  const app = env.DATABASE_URL;
  const selected = env.MIGRATION_DATABASE_URL || app || "";
  if (!app) return selected;
  const target = new URL(app);
  if (decodeURIComponent(target.pathname) !== "/ddpos_test") return selected;

  const test = env.TEST_DATABASE_URL;
  const urls = [app, selected, ...(test ? [test] : [])].map(value => new URL(value));
  for (const url of urls) {
    if (!["postgresql:", "postgres:"].includes(url.protocol) ||
        url.hostname !== target.hostname || (url.port || "5432") !== (target.port || "5432") ||
        url.pathname !== "/ddpos_test" || url.username !== target.username ||
        [...url.searchParams].some(([key, value]) => key !== "schema" || value !== "public")) {
      throw new Error("Isolated test database targets differ. Verify host, port, database, role and schema before using Prisma.");
    }
  }
  return selected;
}
