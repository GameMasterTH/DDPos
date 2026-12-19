import "dotenv/config";
import { expect, test } from "@playwright/test";
import { hashPassword } from "../../lib/server/password";
import { createCliDb } from "../../prisma/cli-db";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL) {
  throw new Error("TEST_DATABASE_URL is required for E2E tests.");
}

test.beforeEach(async () => {
  const handle = createCliDb(TEST_DB_URL);
  try {
    await handle.prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "AuditLog",
        "Payment",
        "SaleItem",
        "InventoryMovement",
        "Sale",
        "Session",
        "Product",
        "StoreSettings",
        "User"
      RESTART IDENTITY CASCADE
    `);

    await handle.prisma.storeSettings.create({
      data: {
        id: "default",
        storeName: "Marvelle Cake",
        address: "Bangkok",
        contact: "02-000-0000",
        currency: "THB",
        timezone: "Asia/Bangkok",
        receiptFooter: "Thank you for shopping at Marvelle Cake",
      },
    });

    await handle.prisma.user.create({
      data: {
        username: "e2e_manager",
        passwordHash: await hashPassword("ManagerPass123!"),
        role: "MANAGER",
        active: true,
      },
    });
  } finally {
    await handle.close();
  }
});

test("healthcheck, manager setup, cashier RBAC, atomic POS checkout, persistence, and receipt reprint", async ({
  page,
  request,
}) => {
  // 1. Health check endpoint returns 200 ok
  const healthRes = await request.get("/api/health");
  expect(healthRes.status()).toBe(200);
  const healthJson = await healthRes.json();
  expect(healthJson.status).toBe("ok");
  expect(healthJson.database).toBe("ok");

  // 2. Anonymous user visiting /pos is redirected to /login (without Sidebar)
  await page.goto("/pos");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator("aside")).toHaveCount(0);

  // 3. Manager logs in -> lands on /dashboard
  await page.getByLabel("Username").fill("e2e_manager");
  await page.getByLabel("Password").fill("ManagerPass123!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // 4. Manager adds a product in /products
  await page.getByRole("link", { name: "Products" }).click();
  await expect(page).toHaveURL(/\/products$/);
  await page.getByRole("button", { name: "+ Add Product" }).click();
  await page.getByPlaceholder("e.g. MC-001").fill("MC-E2E-1");
  await page.getByPlaceholder("e.g. Chiffon Cake Pandan").fill("E2E Pandan Cake");
  await page.getByPlaceholder("e.g. Cake").fill("Cake");
  await page.getByPlaceholder("e.g. 165.00").fill("150.00");
  await page.locator('input[type="number"]').fill("5");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("cell", { name: "E2E Pandan Cake" }),
  ).toBeVisible();

  // 5. Manager creates a Cashier account in /settings, then signs out
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByPlaceholder("Username (min 3 chars)").fill("e2e_cashier");
  await page.getByPlaceholder("Password (min 8 chars)").fill("CashierPass123!");
  await page.getByRole("button", { name: "+ Create User" }).click();
  await expect(page.getByText('Created cashier account "e2e_cashier".')).toBeVisible();

  await page.getByRole("button", { name: "Sign Out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  // 6. Cashier logs in -> lands on /pos and sees the product created by Manager
  await page.getByLabel("Username").fill("e2e_cashier");
  await page.getByLabel("Password").fill("CashierPass123!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await expect(
    page.getByRole("heading", { name: "E2E Pandan Cake" }),
  ).toBeVisible();

  // 7. Cashier is blocked from /products (server-side RBAC redirect to /pos)
  await page.goto("/products");
  await expect(page).toHaveURL(/\/pos$/);

  // 8. Cashier adds product, enters cash received ฿200, and checks out
  await page.getByText("E2E Pandan Cake").click();
  await page.getByLabel("Cash Received (THB ฿)").fill("200");
  await page.getByRole("button", { name: "Checkout" }).click();

  const receipt = page.locator("#receipt");
  await expect(receipt).toBeVisible();
  await expect(receipt).toContainText("฿150.00");
  await expect(receipt).toContainText("฿200.00");
  await expect(receipt).toContainText("฿50.00");
  await expect(receipt).toContainText("e2e_cashier");
  await receipt.getByRole("button", { name: "Close" }).click();

  // 9. Navigate to /transactions, reload page, and reprint immutable receipt
  await page.getByRole("link", { name: "Transactions" }).click();
  await expect(page).toHaveURL(/\/transactions$/);
  await page.reload();
  await expect(
    page.getByRole("cell", { name: "e2e_cashier" }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Receipt / Reprint" }).first().click();
  await expect(page.locator("#receipt")).toContainText("฿150.00");
});
