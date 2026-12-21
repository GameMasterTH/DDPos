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
        "SaleDiscount",
        "SaleItem",
        "InventoryMovement",
        "Sale",
        "CashMovement",
        "Shift",
        "Session",
        "StockReceiptItem",
        "StockReceipt",
        "Supplier",
        "StockConversion",
        "ConversionRule",
        "BundleComponent",
        "Promotion",
        "Product",
        "Category",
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
  await page.getByRole("tab", { name: "หมวดหมู่" }).click();
  await page.getByRole("button", { name: "+ เพิ่มหมวดหมู่" }).click();
  await page.locator("#category-name").fill("Cake");
  await page.getByRole("button", { name: "สร้าง", exact: true }).click();
  await page.getByRole("tab", { name: "สินค้า", exact: true }).click();
  await page.getByRole("button", { name: "+ เพิ่มสินค้า" }).click();
  await page.getByPlaceholder("e.g. MC-001").fill("MC-E2E-1");
  await page.getByPlaceholder("e.g. Chiffon Cake Pandan").fill("E2E Pandan Cake");
  await page.getByRole("combobox", { name: "หมวดหมู่" }).selectOption({ label: "Cake" });
  await page.getByPlaceholder("e.g. 165.00").fill("150.00");
  await page.locator('input[type="number"]').last().fill("5");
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

  // 7b. Cashier opens a shift in /shifts before checkout
  await page.getByRole("link", { name: "Shifts" }).click();
  await expect(page).toHaveURL(/\/shifts$/);
  await page.getByLabel(/Starting Cash/i).fill("1000");
  await page.getByRole("button", { name: "Open Shift" }).click();
  await expect(page.getByText("OPEN").first()).toBeVisible();
  await page.getByRole("link", { name: "POS" }).click();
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
  const reprintedReceipt = page.locator("#receipt");
  await expect(reprintedReceipt).toContainText("฿150.00");
  await expect(reprintedReceipt).toContainText("สำเนา");
  await expect(reprintedReceipt).toHaveAttribute("data-paper-size", "A4");
});

test("POS category chips, Enter SKU lookup, low-stock guard, clear cart confirm, and live price-change recovery", async ({
  page,
}) => {
  const setupHandle = createCliDb(TEST_DB_URL);
  let cakeProductId = "";
  try {
    const posCashier = await setupHandle.prisma.user.create({
      data: {
        username: "e2e_pos_cashier",
        passwordHash: await hashPassword("CashierPass123!"),
        role: "CASHIER",
        active: true,
      },
    });

    await setupHandle.prisma.shift.create({
      data: {
        cashierId: posCashier.id,
        cashierNameSnapshot: posCashier.username,
        status: "OPEN",
        openRequestId: `e2e-pos-open-${posCashier.id}`,
        openingCashMinor: 100000,
      },
    });

    const cake = await setupHandle.prisma.product.create({
      data: {
        sku: "MC-CAKE-LOW",
        name: "Low Stock Pandan Cake",
        categoryMaster: { connectOrCreate: { where: { name: "Cake" }, create: { name: "Cake" } } },
        priceMinor: 15000,
        stockQty: 3,
        active: true,
      },
    });
    cakeProductId = cake.id;

    await setupHandle.prisma.product.create({
      data: {
        sku: "MC-BRN-1",
        name: "Fudge Brownie Box",
        categoryMaster: { connectOrCreate: { where: { name: "Brownies" }, create: { name: "Brownies" } } },
        priceMinor: 12000,
        stockQty: 5,
        active: true,
      },
    });

    await setupHandle.prisma.product.create({
      data: {
        sku: "MC-INACT",
        name: "Retired Cake",
        categoryMaster: { connectOrCreate: { where: { name: "Cake" }, create: { name: "Cake" } } },
        priceMinor: 9900,
        stockQty: 4,
        active: false,
      },
    });
  } finally {
    await setupHandle.close();
  }

  // 1. Log in as cashier -> /pos
  await page.goto("/login");
  await page.getByLabel("Username").fill("e2e_pos_cashier");
  await page.getByLabel("Password").fill("CashierPass123!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/pos$/);

  // 2. Verify low-stock badge is visible
  await expect(page.getByText("Low: 3")).toBeVisible();

  // 3. Category chip filtering
  await page.getByRole("button", { name: "Brownies" }).click();
  await expect(
    page.getByRole("heading", { name: "Fudge Brownie Box" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Low Stock Pandan Cake" }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "All" }).click();
  await expect(
    page.getByRole("heading", { name: "Low Stock Pandan Cake" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Fudge Brownie Box" }),
  ).toBeVisible();

  // 4. Enter SKU lookup 4 times on stock=3 item -> stops at 3 and alerts on 4th
  const searchInput = page.getByPlaceholder(
    "Search name, category, or enter SKU...",
  );
  for (let i = 0; i < 3; i++) {
    await searchInput.fill("MC-CAKE-LOW");
    await searchInput.press("Enter");
    await expect(searchInput).toHaveValue("");
  }
  await expect(page.getByText("Total Item").locator("..")).toContainText("3");

  const posAlert = page.locator('[role="alert"]:not(#__next-route-announcer__)');
  await searchInput.fill("MC-CAKE-LOW");
  await searchInput.press("Enter");
  await expect(posAlert).toContainText("only 3 in stock");
  await expect(page.getByText("Total Item").locator("..")).toContainText("3");

  // 5. Enter inactive SKU -> error shown, cart unchanged
  await searchInput.fill("MC-INACT");
  await searchInput.press("Enter");
  await expect(posAlert).toBeVisible();
  await expect(page.getByText("Cart (1)")).toBeVisible();
  await expect(page.getByText("Total Item").locator("..")).toContainText("3");

  // 6. Clear Cart confirmation modal: Cancel keeps cart, Confirm Clear empties it
  await page.getByRole("button", { name: "Clear Cart" }).click();
  const confirmDialog = page.getByRole("dialog");
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(confirmDialog).toHaveCount(0);
  await expect(page.getByText("Cart (1)")).toBeVisible();

  await page.getByRole("button", { name: "Clear Cart" }).click();
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole("button", { name: "Confirm Clear" }).click();
  await expect(page.getByText("Cart (0)")).toBeVisible();
  await expect(page.getByText("No items selected")).toBeVisible();

  // 7. Live PRICE_CHANGED recovery (reset search filter left by invalid SKU lookup)
  await page.getByRole("button", { name: "Reset Filters" }).click();
  await page.getByText("Low Stock Pandan Cake").click();
  await page.getByLabel("Cash Received (THB ฿)").fill("200");

  const priceHandle = createCliDb(TEST_DB_URL);
  try {
    await priceHandle.prisma.product.update({
      where: { id: cakeProductId },
      data: { priceMinor: 17500 },
    });
  } finally {
    await priceHandle.close();
  }

  await page.getByRole("button", { name: "Checkout" }).click();
  await expect(posAlert).toContainText(
    "Prices or stock were refreshed.",
  );
  await expect(
    page.getByText("Total", { exact: true }).locator(".."),
  ).toContainText("฿175.00");

  // Retry Checkout with refreshed price (฿200 >= ฿175 -> ฿25 change)
  await page.getByRole("button", { name: "Checkout" }).click();
  const receipt = page.locator("#receipt");
  await expect(receipt).toBeVisible();
  await expect(receipt).toContainText("฿175.00");
  await expect(receipt).toContainText("฿200.00");
  await expect(receipt).toContainText("฿25.00");
});

test("cashier shift lifecycle: open shift, cash in, POS sale, and close shift with exact reconciliation", async ({
  page,
}) => {
  const setupHandle = createCliDb(TEST_DB_URL);
  try {
    await setupHandle.prisma.user.create({
      data: {
        username: "e2e_shift_cashier",
        passwordHash: await hashPassword("CashierPass123!"),
        role: "CASHIER",
        active: true,
      },
    });

    await setupHandle.prisma.product.create({
      data: {
        sku: "MC-SHIFT-1",
        name: "Shift Reconciliation Cake",
        categoryMaster: { connectOrCreate: { where: { name: "Cake" }, create: { name: "Cake" } } },
        priceMinor: 15000,
        stockQty: 5,
        active: true,
      },
    });
  } finally {
    await setupHandle.close();
  }

  // 1. Log in as cashier -> /pos
  await page.goto("/login");
  await page.getByLabel("Username").fill("e2e_shift_cashier");
  await page.getByLabel("Password").fill("CashierPass123!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/pos$/);

  // 2. Navigate to /shifts and open a shift with starting cash 1000.00
  await page.getByRole("link", { name: "Shifts" }).click();
  await expect(page).toHaveURL(/\/shifts$/);
  await page.getByLabel(/Starting Cash/i).fill("1000.00");
  await page.getByRole("button", { name: "Open Shift" }).click();
  await expect(page.getByText("OPEN").first()).toBeVisible();

  // 3. Record Cash In 200.00 with reason "Change coins"
  const movementType = page.getByLabel(/Type/i);
  if ((await movementType.count()) > 0) {
    await movementType.selectOption("CASH_IN");
  }
  await page.getByLabel(/Amount/i).fill("200.00");
  await page.getByLabel(/Reason/i).fill("Change coins");
  await page.getByRole("button", { name: "Record Cash Movement" }).click();
  await expect(page.getByText("Change coins")).toBeVisible();

  // 4. Complete a POS sale for 150.00
  await page.getByRole("link", { name: "POS" }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await page.getByText("Shift Reconciliation Cake").click();
  await page.getByLabel("Cash Received (THB ฿)").fill("150");
  await page.getByRole("button", { name: "Checkout" }).click();
  const receipt = page.locator("#receipt");
  await expect(receipt).toBeVisible();
  await expect(receipt).toContainText("฿150.00");
  await receipt.getByRole("button", { name: "Close" }).click();

  // 5. Return to /shifts, verify Expected Cash is ฿1,350.00, and close shift
  await page.getByRole("link", { name: "Shifts" }).click();
  await expect(page).toHaveURL(/\/shifts$/);
  await expect(page.getByText("฿1,350.00").first()).toBeVisible();

  await page.getByLabel(/Counted Cash/i).fill("1350.00");
  await page.getByRole("button", { name: "Close Shift" }).click();
  const confirmDialog = page.getByRole("dialog");
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole("button", { name: "Confirm Close" }).click();

  // 6. Verify shift is CLOSED with difference ฿0.00
  await expect(page.getByText("CLOSED").first()).toBeVisible();
  await expect(page.getByText("฿0.00").first()).toBeVisible();
});
