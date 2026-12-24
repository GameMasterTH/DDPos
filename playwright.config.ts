import "dotenv/config";
import { defineConfig, devices } from "@playwright/test";
import { testDatabaseUrl } from "./tests/database-target";

const testDbUrl = testDatabaseUrl(process.env.TEST_DATABASE_URL).href;

const tabletWebKit = process.env.E2E_TABLET_WEBKIT === "true";

export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/verify-database.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  use: {
    baseURL: "http://localhost:3100",
    trace: "on-first-retry",
  },
  projects: tabletWebKit ? [
    {
      name: "tablet-webkit",
      testMatch: /pos-workflow\.spec\.ts$/,
      grep: /tablet touch/,
      use: { ...devices["iPad Pro 11"] },
    },
  ] : [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    // WebKit on HTTP localhost needs the local development session policy.
    // Keep the default Chromium project on the normal production build.
    command: tabletWebKit ? "npx next dev -H localhost -p 3100" : "npx next start -H localhost -p 3100",
    url: "http://localhost:3100/api/health",
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      ...process.env,
      DATABASE_URL: testDbUrl,
    },
  },
});
