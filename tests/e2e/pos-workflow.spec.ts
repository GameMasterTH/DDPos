import "dotenv/config";
import { expect, test, type Page } from "@playwright/test";
import { hashPassword } from "../../lib/server/password";
import { createCliDb } from "../../prisma/cli-db";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DB_URL || new URL(TEST_DB_URL).pathname !== "/ddpos_test") {
  throw new Error("TEST_DATABASE_URL is required for E2E tests.");
}

async function openProfile(page: Page) {
  const header = page.getByRole("banner");
  await header.getByLabel("บัญชีผู้ใช้").click();
  return header;
}

test.beforeEach(async () => {
  const handle = createCliDb(TEST_DB_URL);
  try {
    await handle.prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "Ingredient",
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

  // 2. Anonymous user visiting /pos is redirected to /login
  await page.goto("/pos");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("navigation", { name: "เมนูนำทางหลัก" })).toHaveCount(0);

  // 3. Manager logs in and lands on Home
  await page.getByLabel("Username").fill("e2e_manager");
  await page.getByLabel("Password").fill("ManagerPass123!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL("/");

  // 4. Manager adds a product in /products
  await page.getByRole("link", { name: "รายการสินค้า" }).click();
  await expect(page).toHaveURL(/\/products$/);
  await page.getByRole("tab", { name: "หมวดหมู่" }).click();
  await page.getByRole("button", { name: "เพิ่มหมวดหมู่" }).click();
  await page.locator("#category-name").fill("Cake");
  await page.locator("#category-description").fill("Fresh cakes");
  await page.getByRole("dialog").getByText("สีชมพู", { exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "สร้าง" }).click();
  await expect(page.getByRole("cell", { name: "Cake", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "สีชมพู" })).toBeVisible();
  await page.getByRole("tab", { name: "สินค้า", exact: true }).click();
  await page.locator("main header").getByRole("button", { name: "เพิ่มสินค้า" }).click();
  await page.getByPlaceholder("e.g. MC-001").fill("MC-E2E-1");
  await page.getByPlaceholder("e.g. Chiffon Cake Pandan").fill("E2E Pandan Cake");
  await page.locator("#product-category-input").selectOption({ label: "Cake" });
  await page.getByPlaceholder("e.g. 165.00").fill("150.00");
  await page.locator('input[type="number"]').last().fill("5");
  await page.getByRole("button", { name: "บันทึก" }).click();
  await expect(
    page.getByRole("cell", { name: "E2E Pandan Cake", exact: true }),
  ).toBeVisible();

  // 5. Manager creates a Cashier account in /settings, then signs out
  await page.getByRole("link", { name: "ตั้งค่าร้าน" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByPlaceholder("Username (min 3 chars)").fill("e2e_cashier");
  await page.getByPlaceholder("Password (min 8 chars)").fill("CashierPass123!");
  await page.getByRole("button", { name: "+ Create User" }).click();
  await expect(page.getByText('Created cashier account "e2e_cashier".')).toBeVisible();

  await (await openProfile(page)).getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page).toHaveURL(/\/login$/);

  // 6. Cashier logs in and opens POS from Home
  await page.getByLabel("Username").fill("e2e_cashier");
  await page.getByLabel("Password").fill("CashierPass123!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL("/");
  await page.getByRole("link", { name: "POS", exact: true }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await expect(
    page.getByRole("heading", { name: "E2E Pandan Cake" }),
  ).toBeVisible();

  // 7. Cashier is blocked from /products (server-side RBAC redirect to /pos)
  await page.goto("/products");
  await expect(page).toHaveURL(/\/pos$/);

  // 7b. Cashier opens a shift in /shifts before checkout
  await (await openProfile(page)).getByRole("link", { name: "จัดการกะ" }).click();
  await expect(page).toHaveURL(/\/shifts$/);
  await page.getByLabel(/Starting Cash/i).fill("1000");
  await page.getByRole("button", { name: "Open Shift" }).click();
  await expect(page.getByText("OPEN").first()).toBeVisible();
  await page.getByRole("link", { name: "POS", exact: true }).click();
  await expect(page).toHaveURL(/\/pos$/);

  // 8. Cashier adds product, enters cash received ฿200, and checks out
  await page.getByText("E2E Pandan Cake").click();
  await page.getByRole("button", { name: "ชำระเงิน (Checkout)" }).click();
  await page.getByLabel("รับเงินสด (บาท ฿)").fill("200");
  await page.getByRole("button", { name: /ยืนยันการชำระเงิน/ }).click();

  const receipt = page.locator("#receipt");
  await expect(receipt).toBeVisible();
  await expect(receipt).toContainText("฿150.00");
  await expect(receipt).toContainText("฿200.00");
  await expect(receipt).toContainText("฿50.00");
  await expect(receipt).toContainText("e2e_cashier");
  await receipt.getByRole("button", { name: "Close" }).click();

  // 9. Navigate to /transactions, reload page, and reprint immutable receipt
  await page.getByRole("link", { name: "ประวัติการขาย" }).click();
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
  await reprintedReceipt.getByRole("button", { name: "58mm" }).click();
  await expect(reprintedReceipt).toHaveAttribute("data-paper-size", "58mm");
  await page.emulateMedia({ media: "print" });
  await expect(reprintedReceipt.locator(".receipt-item").first()).toBeVisible();
  await expect(reprintedReceipt.getByText("Print Receipt")).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await page.keyboard.press("Escape");
  await expect(reprintedReceipt).toHaveCount(0);
});

test("manager workspaces fit mobile and desktop, preserve report ranges and dismiss dialogs", async ({ page }, testInfo) => {
  await page.goto("/login");
  await page.getByLabel("Username").fill("e2e_manager");
  await page.getByLabel("Password").fill("ManagerPass123!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL("/");

  const main = page.getByRole("main");
  for (const route of ["shifts", "transactions", "reports", "promotions", "settings"]) {
    await page.goto("/" + route);
    await expect(page).toHaveURL(new RegExp("/" + route + "$"));
    await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
    for (const width of [1440, 768, 360]) {
      await page.setViewportSize({ width, height: 860 });
      await expect.poll(() => main.evaluate(el => el.scrollWidth - el.clientWidth),
        { message: route + " at " + width }).toBeLessThanOrEqual(1);
      await page.screenshot({ animations: "disabled", path: testInfo.outputPath(route + "-" + width + ".png") });
    }
    if (route === "promotions") {
      await page.locator("#promo-type").selectOption("PERCENT_DISCOUNT");
      await expect(page.locator("#promo-percent")).toBeVisible();
      await page.locator("#promo-type").selectOption("BUY_X_GET_Y");
      await expect(page.locator("#promo-buy-qty")).toBeVisible();
      await page.locator("#promo-name").fill("Weekend offer");
      await page.getByRole("button", { name: "Create Promotion" }).click();
      await page.getByRole("button", { name: "Deactivate Weekend offer" }).click();
      await expect(page.getByRole("button", { name: "Activate Weekend offer", exact: true })).toBeVisible();
    }
  }

  const reset = page.getByRole("button", { name: "Reset password for e2e_manager" });
  await reset.click();
  const dialog = page.getByRole("dialog", { name: "Reset Password" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('button[type="submit"]')).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(reset).toBeFocused();

  await page.goto("/reports");
  await page.locator("#report-from").fill("2025-05-02");
  await page.locator("#report-to").fill("2025-05-01");
  const apply = page.getByRole("button", { name: "Apply Range" });
  await apply.click();
  await expect(main.getByRole("alert")).toContainText("Start date cannot be after end date");
  await page.locator("#report-to").fill("2025-05-03");
  await apply.click();
  await expect(page).toHaveURL(/reports\?from=2025-05-02&to=2025-05-03$/);
  for (const name of ["Export CSV", "Export Refunds CSV"]) {
    const link = page.getByRole("link", { name });
    await expect(link).toHaveAttribute("href", /from=2025-05-02&to=2025-05-03$/);
    const download = page.waitForEvent("download");
    await link.click();
    expect((await download).suggestedFilename()).toMatch(/\.csv$/);
  }
  await page.goto("/reports?from=invalid");
  await main.getByRole("link", { name: "Reset to Default Range" }).click();
  await expect(page.locator("#report-from")).toBeVisible();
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
        inventoryMovements: { create: { delta: 3, reason: "OPENING_STOCK", actorId: posCashier.id } },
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
        inventoryMovements: { create: { delta: 5, reason: "OPENING_STOCK", actorId: posCashier.id } },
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
        inventoryMovements: { create: { delta: 4, reason: "OPENING_STOCK", actorId: posCashier.id } },
        active: false,
      },
    });
  } finally {
    await setupHandle.close();
  }

  // 1. Log in as cashier and open POS
  await page.goto("/login");
  await page.getByLabel("Username").fill("e2e_pos_cashier");
  await page.getByLabel("Password").fill("CashierPass123!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL("/");
  await page.getByRole("link", { name: "POS", exact: true }).click();
  await expect(page).toHaveURL(/\/pos$/);

  // 2. Verify low-stock badge is visible
  await expect(page.getByText("ใกล้หมด 3 ชิ้น")).toBeVisible();

  // 3. Category chip filtering
  await page.getByRole("button", { name: "Brownies" }).click();
  await expect(
    page.getByRole("heading", { name: "Fudge Brownie Box" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Low Stock Pandan Cake" }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "ทั้งหมด" }).click();
  await expect(
    page.getByRole("heading", { name: "Low Stock Pandan Cake" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Fudge Brownie Box" }),
  ).toBeVisible();

  // 4. Enter SKU lookup 4 times on stock=3 item -> stops at 3 and alerts on 4th
  const searchInput = page.getByPlaceholder("ค้นหาสินค้า...");
  for (let i = 0; i < 3; i++) {
    await searchInput.fill("MC-CAKE-LOW");
    await searchInput.press("Enter");
    await expect(searchInput).toHaveValue("");
  }
  await expect(page.getByText("ตะกร้าสินค้า (3)")).toBeVisible();

  const posAlert = page.locator('[role="alert"]:not(#__next-route-announcer__)');
  await searchInput.fill("MC-CAKE-LOW");
  await searchInput.press("Enter");
  await expect(posAlert).toContainText("คงเหลือในสต็อก 3 ชิ้น");
  await expect(page.getByText("ตะกร้าสินค้า (3)")).toBeVisible();

  // 5. Enter inactive SKU -> error shown, cart unchanged
  await searchInput.fill("MC-INACT");
  await searchInput.press("Enter");
  await expect(posAlert).toBeVisible();
  await expect(page.getByText("ตะกร้าสินค้า (3)")).toBeVisible();

  // 6. Clear Cart confirmation modal: Cancel keeps cart, Confirm Clear empties it
  await page.getByRole("button", { name: "ล้างตะกร้า" }).click();
  const confirmDialog = page.getByRole("dialog");
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole("button", { name: "ยกเลิก" }).click();
  await expect(confirmDialog).toHaveCount(0);
  await expect(page.getByText("ตะกร้าสินค้า (3)")).toBeVisible();

  await page.getByRole("button", { name: "ล้างตะกร้า" }).click();
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole("button", { name: "ยืนยันล้างตะกร้า" }).click();
  await expect(page.getByText("ตะกร้าสินค้า (0)")).toBeVisible();
  await expect(page.getByText("ยังไม่มีสินค้าในตะกร้า")).toBeVisible();

  // 7. Live PRICE_CHANGED recovery (reset search filter left by invalid SKU lookup)
  await page.getByRole("button", { name: "ล้างตัวกรอง" }).click();
  await page.getByText("Low Stock Pandan Cake").click();
  await page.getByRole("button", { name: "ชำระเงิน (Checkout)" }).click();
  await page.getByLabel("รับเงินสด (บาท ฿)").fill("200");

  const priceHandle = createCliDb(TEST_DB_URL);
  try {
    await priceHandle.prisma.product.update({
      where: { id: cakeProductId },
      data: { priceMinor: 17500 },
    });
  } finally {
    await priceHandle.close();
  }

  await page.getByRole("button", { name: /ยืนยันการชำระเงิน/ }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "ราคาหรือสต็อกสินค้ามีการเปลี่ยนแปลง",
  );
  await expect(
    page.getByText("ยอดสุทธิที่ต้องชำระ", { exact: true }).locator(".."),
  ).toContainText("฿175.00");

  // Retry Checkout with refreshed price (฿200 >= ฿175 -> ฿25 change)
  await page.getByRole("button", { name: /ยืนยันการชำระเงิน/ }).click();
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
    const shiftCashier = await setupHandle.prisma.user.create({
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
        inventoryMovements: { create: { delta: 5, reason: "OPENING_STOCK", actorId: shiftCashier.id } },
        active: true,
      },
    });
  } finally {
    await setupHandle.close();
  }

  // 1. Log in as cashier and land on Home
  await page.goto("/login");
  await page.getByLabel("Username").fill("e2e_shift_cashier");
  await page.getByLabel("Password").fill("CashierPass123!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL("/");

  // 2. Navigate to /shifts and open a shift with starting cash 1000.00
  await (await openProfile(page)).getByRole("link", { name: "จัดการกะ" }).click();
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

  // 4. Complete a POS sale for 150.00 using the mobile cart drawer
  await page.setViewportSize({ width: 390, height: 740 });
  await page.getByRole("link", { name: "POS", exact: true }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await page.getByText("Shift Reconciliation Cake").click();
  await page.getByRole("button", { name: "ดูตะกร้า / ชำระเงิน" }).click();
  await page.getByRole("dialog", { name: "ตะกร้าสินค้า" }).getByRole("button", { name: "ชำระเงิน (Checkout)" }).click();
  for (const viewport of [{ width: 820, height: 1180 }, { width: 1180, height: 820 }]) {
    await page.setViewportSize(viewport);
    await expect(page.getByLabel("รับเงินสด (บาท ฿)")).toBeInViewport();
    await expect(page.getByRole("button", { name: /ยืนยันการชำระเงิน/ })).toBeInViewport();
  }
  await page.setViewportSize({ width: 390, height: 740 });
  await page.getByLabel("รับเงินสด (บาท ฿)").fill("150");
  await page.getByRole("button", { name: /ยืนยันการชำระเงิน/ }).click();
  const receipt = page.locator("#receipt");
  await expect(receipt).toBeVisible();
  await expect(receipt).toContainText("฿150.00");
  await receipt.getByRole("button", { name: "Close" }).click();

  // 5. Return to /shifts, verify Expected Cash is ฿1,350.00, and close shift
  await (await openProfile(page)).getByRole("link", { name: "จัดการกะ" }).click();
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

  await (await openProfile(page)).getByRole("button", { name: "ออกจากระบบ" }).click();
  await page.getByLabel("Username").fill("e2e_manager");
  await page.getByLabel("Password").fill("ManagerPass123!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL("/");
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/shifts");
  await page.getByRole("button", { name: "Add Note" }).click();
  const note = page.getByRole("dialog", { name: "Add Reconciliation Note" });
  await note.getByRole("textbox").fill("Verified cash count");
  await note.getByRole("button", { name: "Save Note" }).click();
  await expect(note).toHaveCount(0);
  await page.goto("/transactions");
  await page.getByRole("combobox", { name: "Status" }).selectOption("COMPLETED");
  await page.getByRole("button", { name: "Apply Filters" }).click();
  await expect(page).toHaveURL(/status=COMPLETED/);
  const voidButton = page.getByRole("button", { name: "Void", exact: true });
  await voidButton.click();
  const voidDialog = page.getByRole("dialog", { name: "Void Sale" });
  const confirm = voidDialog.getByRole("button", { name: "Confirm Void" });
  await expect(confirm).toBeDisabled();
  await voidDialog.getByRole("textbox").fill("Review only");
  await voidDialog.getByRole("checkbox").check();
  await expect(confirm).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(voidButton).toBeFocused();
  await page.goto("/reports");
  await expect(page.getByRole("table", { name: "เงินสดขายและคืนตามกะ" })).toContainText("฿150.00");
  await page.getByText("รายละเอียดตามวันที่ขายเดิมและสถานะบิลปัจจุบัน", { exact: true }).click();
  await expect(page.getByRole("table", { name: "Top Products" })).toContainText("Shift Reconciliation Cake");
  await expect(page.getByRole("table", { name: "Daily Breakdown" })).toContainText("฿150.00");
});

test("category table scroll, rename, deactivation and product edit retention", async ({ page }, testInfo) => {
  const handle = createCliDb(TEST_DB_URL);
  let categoryId: string;
  try {
    const parent = await handle.prisma.category.create({ data: { name: "เบเกอรี่", color: "amber" } });
    const child = await handle.prisma.category.create({
      data: { name: "เค้ก", parentId: parent.id, color: "pink" },
    });
    categoryId = child.id;
    await handle.prisma.product.create({
      data: { name: "ชิฟฟอน", categoryId, sku: "CAKE-1", priceMinor: 5000 },
    });
    await handle.prisma.category.createMany({
      data: Array.from({ length: 18 }, (_, i) => ({ name: "หมวดทดสอบ " + (i + 1) })),
    });
  } finally {
    await handle.close();
  }

  await page.setViewportSize({ width: 1440, height: 760 });
  await page.goto("/login");
  await page.getByLabel("Username").fill("e2e_manager");
  await page.getByLabel("Password").fill("ManagerPass123!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL("/");
  await page.goto("/products");
  const tab = page.getByRole("tab", { name: "หมวดหมู่" });
  await tab.click();
  const panel = page.getByRole("tabpanel");
  const header = panel.locator("th").first();
  await expect(header).toBeVisible();
  const scroll = await header.evaluate((th) => {
    const top = th.getBoundingClientRect().top;
    let container = th.parentElement!;
    while (container && !/auto|scroll/.test(getComputedStyle(container).overflowY)) {
      container = container.parentElement!;
    }
    container.scrollTop = 250;
    const main = document.querySelector("main")!;
    return {
      scrolled: container.scrollTop,
      moved: Math.abs(th.getBoundingClientRect().top - top),
      overflow: Math.max(main.scrollHeight - main.clientHeight, document.documentElement.scrollHeight - innerHeight),
    };
  });
  expect(scroll.scrolled).toBeGreaterThan(0);
  expect(scroll.moved).toBeLessThan(2);
  expect(scroll.overflow).toBeLessThanOrEqual(1);
  await panel.locator("input").first().fill("เค้ก");
  const row = panel.getByRole("row").filter({ hasText: "เค้ก" });
  await expect(row).toContainText("เบเกอรี่");
  await page.locator("main").screenshot({ path: testInfo.outputPath("category-table.png") });
  await row.getByRole("button", { name: /แก้ไข/ }).click();
  await page.locator("#category-name").fill("เค้กผลไม้");
  await page.getByRole("dialog").getByRole("button", { name: "บันทึก" }).click();
  await expect(row).toContainText("เค้กผลไม้");
  await row.getByRole("button", { name: /ปิดใช้งาน/ }).click();
  await expect(row).toHaveCount(0);
  await panel.getByRole("button", { name: /แสดง.*ปิดใช้งาน/ }).click();
  await expect(row).toContainText("ปิดใช้งาน");

  await page.getByRole("tab", { name: "สินค้า", exact: true }).click();
  await expect(page.getByRole("cell", { name: "เค้กผลไม้" })).toBeVisible();
  await page.getByRole("button", { name: "แก้ไข ชิฟฟอน" }).click();
  await expect(page.locator("#product-category-input")).toHaveValue(categoryId);
  await page.getByRole("button", { name: "ปิดหน้าต่าง" }).click();
  await page.locator("main header").getByRole("button", { name: "เพิ่มสินค้า" }).click();
  await expect(page.locator("#product-category-input option").filter({ hasText: "เค้กผลไม้" })).toHaveCount(0);
  await page.getByRole("button", { name: "ปิดหน้าต่าง" }).click();
  await tab.click();
  await panel.getByRole("button", { name: /แสดง.*ปิดใช้งาน/ }).click();
  await row.getByRole("button", { name: /เปิดใช้งาน/ }).click();
  await expect(row).toContainText("ใช้งานอยู่");
  await page.getByRole("button", { name: "เพิ่มหมวดหมู่" }).click();
  await expect(page.locator("#category-name")).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("category-modal.png") });
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "เพิ่มหมวดหมู่" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "สร้าง" })).toBeInViewport();
});

test.describe("tablet touch", () => {
  test.use({ hasTouch: true, viewport: { width: 820, height: 1180 } });

  test("a lost response after commit can be retried once and printed on A4", async ({ page, browserName }) => {
    const db = createCliDb(TEST_DB_URL);
    try {
      const manager = await db.prisma.user.findUniqueOrThrow({ where: { username: "e2e_manager" } });
      const product = await db.prisma.product.create({
        data: {
          name: "Tablet Cake", sku: "TAB-1", priceMinor: 12000, stockQty: 2,
          categoryMaster: { create: { name: "Tablet" } },
          inventoryMovements: { create: { actorId: manager.id, delta: 2, reason: "OPENING_STOCK" } },
        },
      });
      await page.goto("/pos");
      await page.getByLabel("Username").fill(manager.username);
      await page.getByLabel("Password").fill("ManagerPass123!");
      await page.getByRole("button", { name: "Sign In" }).tap();
      await expect(page).toHaveURL("/");
      await page.getByRole("link", { name: "POS", exact: true }).tap();
      await expect(page).toHaveURL(/\/pos$/);
      await page.getByRole("heading", { name: product.name }).tap();
      await page.getByRole("button", { name: "ดูตะกร้า / ชำระเงิน" }).tap();
      const cart = page.getByRole("dialog", { name: "ตะกร้าสินค้า" });
      await cart.getByRole("button", { name: "ชำระเงิน (Checkout)" }).tap();
      const cash = page.getByLabel("รับเงินสด (บาท ฿)");
      await cash.tap();
      await cash.pressSequentially("150");
      await page.setViewportSize({ width: 1180, height: 820 });
      const confirm = page.getByRole("button", { name: /ยืนยันการชำระเงิน/ });
      await expect(confirm).toBeInViewport();
      expect((await confirm.boundingBox())!.height).toBeGreaterThanOrEqual(44);

      // Forward the first payment to the real server, then lose only the response.
      let release!: () => void;
      const delayed = new Promise<void>((resolve) => { release = resolve; });
      await page.route("**/pos", async (route) => {
        const response = await route.fetch();
        await delayed;
        await response.dispose();
        await route.abort("failed");
      }, { times: 1 });
      try {
        await confirm.tap();
        await expect(page.getByRole("button", { name: /กำลังชำระเงิน/ })).toBeDisabled();
        await expect.poll(() => db.prisma.payment.count()).toBe(1);
      } finally {
        release();
      }
      await expect(page.getByText(/ลองใหม่โดยไม่คิดเงินซ้ำ/).first()).toBeVisible();
      await expect(cash).toHaveValue("150");
      await confirm.tap();
      const receipt = page.locator("#receipt");
      await expect(receipt).toHaveAttribute("data-paper-size", "A4");
      await expect(receipt).toContainText("฿120.00");
      await page.emulateMedia({ media: "print" });
      await expect(receipt.locator(".receipt-item")).toBeVisible();
      await expect(receipt.getByText("Print Receipt")).toBeHidden();
      if (browserName === "chromium") {
        const pdf = await page.pdf({ preferCSSPageSize: true });
        const pages = pdf.toString("latin1").match(/\/Type\s*\/Page\b/g);
        expect(pages).toHaveLength(1);
        const size = pdf.toString("latin1").match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/);
        expect(Math.abs(Number(size?.[1]) - 595.28)).toBeLessThan(2);
        expect(Math.abs(Number(size?.[2]) - 841.89)).toBeLessThan(2);
      }
      const { prisma } = db;
      expect(await prisma.sale.count()).toBe(1);
      expect(await prisma.payment.count()).toBe(1);
      expect(await prisma.inventoryMovement.count({ where: { reason: "SALE" } })).toBe(1);
      expect(await prisma.auditLog.count({ where: { action: "SALE_COMPLETED" } })).toBe(1);
      expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stockQty).toBe(1);
    } finally {
      await db.close();
    }
  });
});
