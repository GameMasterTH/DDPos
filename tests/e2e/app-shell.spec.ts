import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { hashPassword } from "../../lib/server/password";
import { createCliDb } from "../../prisma/cli-db";

const cashierRoutes = ["/pos", "/shifts", "/transactions"];
const managerRoutes = ["/receiving", "/products", "/dashboard", "/reports", "/promotions", "/settings"];
const bakeryRoutes = ["/ingredients", "/recipes"];
const bakery = process.env.BAKERY_INGREDIENTS_ENABLED === "true";
if (bakery) managerRoutes.push(...bakeryRoutes);
const production = bakery && process.env.BAKERY_PRODUCTION_ENABLED === "true";
if (production) managerRoutes.push("/production");
const ordersEnabled = process.env.BAKERY_ORDERS_ENABLED === "true";
if (ordersEnabled) cashierRoutes.push("/orders");
const navigationName = "เมนูนำทางหลัก";

async function signIn(page: Page, role: "MANAGER" | "CASHIER") {
  const testDbUrl = process.env.TEST_DATABASE_URL;
  if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") throw new Error("Requires isolated ddpos_test.");
  const db = createCliDb(testDbUrl);
  const username = "shell_" + randomUUID().slice(0, 8);
  const password = "ShellTest123!";
  let user: { id: string; username: string };
  try {
    user = await db.prisma.user.create({ data: { username, passwordHash: await hashPassword(password), role } });
  } finally {
    await db.close();
  }

  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("IncorrectPassword!");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page.getByText("Invalid username or password.")).toBeVisible();
  await expect(page).toHaveURL("/login");

  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "เมนูหลัก" })).toBeVisible();

  await page.goto("/login");
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "เมนูหลัก" })).toBeVisible();
  return user;
}

test("manager can open every feature from Home and switch core routes from the bottom navigation", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(page).toHaveURL("/login");
  await expect(page.locator('div[class*="bg2.png"]')).toHaveCSS("background-image", /bg2\.png/);
  await expect(page.getByRole("navigation", { name: navigationName })).toHaveCount(0);
  await signIn(page, "MANAGER");

  const nav = page.getByRole("navigation", { name: navigationName });
  const home = nav.getByRole("link", { name: "หน้าหลัก" });
  const main = page.getByRole("main");
  await expect(page.locator(".app-shell")).toHaveCSS("background-image", /bg2\.png/);
  expect((await page.request.get("/bg2.png")).ok()).toBe(true);
  await expect(page.getByRole("banner")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(home).toHaveAttribute("aria-current", "page");
  await nav.getByRole("link", { name: "ภาพรวมร้าน" }).click();
  await expect(page).toHaveURL("/dashboard");
  await expect(nav.locator('[aria-current="page"]')).toHaveAttribute("href", "/dashboard");

  const ranges = main.getByRole("group", { name: "เลือกช่วงเวลายอดขาย" });
  for (const label of ["7 วัน", "30 วัน", "วันนี้"]) {
    const button = ranges.getByRole("button", { name: label, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(ranges.getByRole("button", { pressed: true })).toHaveCount(1);
  }

  await home.click();
  await expect(page).toHaveURL("/");
  await expect(main.getByRole("heading", { name: "เมนูหลัก" })).toBeVisible();
  await expect(main.getByRole("link")).toHaveCount(cashierRoutes.length + managerRoutes.length);
  if (!production) expect((await page.request.get("/production")).status()).toBe(404);
  if (!ordersEnabled) expect((await page.request.get("/orders")).status()).toBe(404);
  if (!bakery) {
    for (const route of bakeryRoutes) expect((await page.request.get(route)).status()).toBe(404);
  }
  const primaryCards = main.getByRole("region", { name: "เมนูใช้งานหลัก" });
  const secondaryCards = main.getByRole("region", { name: "เมนูรอง" });
  await expect(primaryCards.getByRole("link", { name: /ขายสินค้าหน้าร้าน/ })).toHaveAttribute("href", "/pos");
  await expect(primaryCards.getByRole("link", { name: /จัดการรับสินค้าและสต็อก/ })).toHaveAttribute("href", "/receiving");
  const featureCard = secondaryCards.getByRole("link", { name: "รายการสินค้า" });
  await expect(featureCard).toHaveCSS("border-top-width", "1px");
  await expect(featureCard).toHaveCSS("box-shadow", /rgba/);
  await featureCard.hover();
  await expect(featureCard).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, -2)");
  await page.mouse.down();
  try {
    await expect(featureCard).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 1)");
  } finally {
    await page.mouse.move(2, 2);
    await page.mouse.up();
  }
  const illustrations = main.locator('a img[src^="/menu/"][alt=""]');
  await expect(illustrations).toHaveCount(9);
  await expect.poll(() => illustrations.evaluateAll((images) => images.every((image) =>
    image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0,
  ))).toBe(true);
  await expect(home).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link")).toHaveCount(5);

  for (const route of [...cashierRoutes, ...managerRoutes]) {
    await main.locator(`a[href="${route}"]`).click();
    await expect(page).toHaveURL(route);
    const reachesViewportBottom = await main.evaluate((element) => window.innerHeight - element.getBoundingClientRect().bottom);
    expect(reachesViewportBottom, `Workspace extends under navigation on ${route}`).toBeCloseTo(0, 0);
    if (["/pos", "/transactions", "/dashboard", "/settings"].includes(route)) {
      await expect(nav.locator('[aria-current="page"]')).toHaveAttribute("href", route);
    } else {
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(0);
    }
    await home.click();
  }

  await page.setViewportSize({ width: 985, height: 742 });
  await main.getByRole("link", { name: "ตั้งค่าร้าน", exact: true }).click();
  await expect(page).toHaveURL("/settings");
  const settingsNav = (await nav.boundingBox())!;
  const settingsMain = (await main.boundingBox())!;
  expect(settingsMain.y + settingsMain.height).toBeCloseTo(742, 0);
  const contentBesideNav = await main.evaluate((element, y) => {
    const target = document.elementFromPoint(26, y);
    return target !== element && element.contains(target);
  }, settingsNav.y + 8);
  expect(contentBesideNav).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("settings-floating-nav-985x742.png") });
  await main.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  const lastSetting = main.getByRole("button").last();
  await expect(lastSetting).toBeInViewport({ ratio: 1 });
  const lastSettingBox = (await lastSetting.boundingBox())!;
  expect(lastSettingBox.y + lastSettingBox.height).toBeLessThan(settingsNav.y - 8);
  await home.click();
  await expect(page).toHaveURL("/");

  const layouts = [
    { width: 320, height: 600 },
    { width: 568, height: 360 },
    { width: 768, height: 900 },
    { width: 820, height: 1180 },
    { width: 1180, height: 820 },
    { width: 1024, height: 480 },
    { width: 1280, height: 720 },
    { width: 1366, height: 768 },
    { width: 1440, height: 900 },
    { width: 1920, height: 720 },
    { width: 1920, height: 1080 },
  ];
  for (const viewport of layouts) {
    await page.setViewportSize(viewport);
    await page.mouse.move(2, 2);
    await expect(nav).toBeInViewport({ ratio: 1 });
    await expect.poll(() => main.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    const curve = nav.locator(".bottom-nav-curve");
    const posButton = nav.getByRole("link", { name: "POS", exact: true });
    await expect(nav).toHaveCSS("padding-top", "0px");
    await expect(nav).toHaveCSS("border-top-left-radius", "999px");
    await expect(nav).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(nav).toHaveCSS("backdrop-filter", "none");
    await expect(nav).toHaveCSS("pointer-events", "none");
    await expect(posButton).toHaveCSS("pointer-events", "auto");
    await expect(posButton).toHaveCSS("border-top-left-radius", "50%");
    await expect(posButton).toHaveCSS("background-image", /linear-gradient/);
    await expect(posButton).toBeInViewport({ ratio: 1 });
    const [workspace, bar, button, curveBox] = await Promise.all([main.boundingBox(), nav.boundingBox(), posButton.boundingBox(), curve.boundingBox()]);
    expect(workspace!.y + workspace!.height).toBeCloseTo(bar!.y, 0);
    expect(bar!.x).toBeGreaterThanOrEqual(8);
    expect(bar!.x + bar!.width).toBeLessThanOrEqual(viewport.width - 8);
    expect(bar!.y + bar!.height).toBeLessThanOrEqual(viewport.height - 8);
    expect(button!.x + button!.width / 2).toBeCloseTo(viewport.width / 2, 0);
    expect(button!.height).toBeCloseTo(button!.width, 0);
    expect(button!.height).toBeGreaterThan(bar!.height);
    expect(button!.y).toBeGreaterThanOrEqual(curveBox!.y - 1);
    expect(button!.y).toBeLessThan(bar!.y);
    const edgesAreReachable = await main.evaluate((element, { width, y }) =>
      [24, width - 24].every((x) => element.contains(document.elementFromPoint(x, y))),
      { width: viewport.width, y: bar!.y - 2 },
    );
    expect(edgesAreReachable).toBe(true);
    const cornerTarget = await nav.evaluate((element) => {
      const { x, y } = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(x + 2, y + 2));
    });
    expect(cornerTarget).toBe(false);
    if (viewport.width >= 1024) {
      await expect(page.getByRole("banner")).toBeInViewport({ ratio: 1 });
      const desktopLayout = await main.evaluate((element) => {
        const primary = [...element.querySelectorAll('section[aria-label="เมนูใช้งานหลัก"] a')];
        const secondary = [...element.querySelectorAll('section[aria-label="เมนูรอง"] a')];
        const rows = new Map<number, number>();
        for (const link of secondary) {
          const top = Math.round(link.parentElement!.getBoundingClientRect().top);
          rows.set(top, (rows.get(top) ?? 0) + 1);
        }
        return {
          mainOverflow: element.scrollHeight - element.clientHeight,
          documentOverflow: document.documentElement.scrollHeight - window.innerHeight,
          horizontalOverflow: document.documentElement.scrollWidth - window.innerWidth,
          primaryRows: new Set(primary.map((link) => Math.round(link.getBoundingClientRect().top))).size,
          rows: [...rows.values()],
          consistentCards: secondary.every((link) => {
            const { width, height } = link.getBoundingClientRect();
            const first = secondary[0].getBoundingClientRect();
            return Math.abs(width - first.width) < 1 && Math.abs(height - first.height) < 1;
          }),
          columnsAligned: secondary.slice(rows.values().next().value).every((link, index) =>
            Math.abs(link.getBoundingClientRect().left - secondary[index].getBoundingClientRect().left) < 1,
          ),
          lastLinkBottom: Math.max(...secondary.map((link) => link.getBoundingClientRect().bottom)),
        };
      });
      expect(desktopLayout.mainOverflow).toBeLessThanOrEqual(1);
      expect(desktopLayout.documentOverflow).toBeLessThanOrEqual(1);
      expect(desktopLayout.horizontalOverflow).toBeLessThanOrEqual(1);
      expect(desktopLayout.primaryRows).toBe(1);
      const secondaryCount = cashierRoutes.length + managerRoutes.length - 2;
      const columns = secondaryCount > 10 ? 6 : secondaryCount > 8 ? 5 : 4;
      expect(desktopLayout.rows).toEqual([columns, secondaryCount - columns]);
      expect(desktopLayout.consistentCards).toBe(true);
      expect(desktopLayout.columnsAligned).toBe(true);
      expect(desktopLayout.lastLinkBottom).toBeLessThanOrEqual(curveBox!.y + 1);
    }
    await page.screenshot({ path: testInfo.outputPath(`home-${viewport.width}x${viewport.height}.png`) });
    if (viewport.width === 320) {
      const settingsCard = secondaryCards.getByRole("link", { name: "ตั้งค่าร้าน" });
      await settingsCard.click({ trial: true });
      await expect(settingsCard).toBeInViewport({ ratio: 1 });
      await main.evaluate((element) => { element.scrollTop = 0; });
    }
  }

  await nav.getByRole("link", { name: "POS", exact: true }).click();
  await expect(page).toHaveURL("/pos");
  const checkout = main.getByRole("button", { name: "ชำระเงิน (Checkout)" });
  await expect(checkout).toBeInViewport({ ratio: 1 });
  const [checkoutBox, desktopNavBox] = await Promise.all([checkout.boundingBox(), nav.boundingBox()]);
  expect(checkoutBox!.y + checkoutBox!.height).toBeLessThanOrEqual(desktopNavBox!.y);
  await home.click();
  await expect(page).toHaveURL("/");

  await home.focus();
  await page.keyboard.press("Tab");
  const transactions = nav.getByRole("link", { name: "ประวัติการขาย" });
  await expect(transactions).toBeFocused();
  await expect(transactions).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/transactions");
  await page.goBack();
  await expect(page).toHaveURL("/");
  await expect(home).toHaveAttribute("aria-current", "page");

  const header = page.getByRole("banner");
  await header.getByLabel("บัญชีผู้ใช้").click();
  await header.getByRole("link", { name: "จัดการกะ" }).click();
  await expect(page).toHaveURL("/shifts");
  await header.getByLabel("บัญชีผู้ใช้").click();
  await expect(header.getByRole("link", { name: "จัดการกะ" })).toHaveAttribute("aria-current", "page");
  await header.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page).toHaveURL("/login");
  await expect(nav).toHaveCount(0);
});

test("cashier navigation respects permissions and leaves room for the mobile cart", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 600 });
  await signIn(page, "CASHIER");

  const nav = page.getByRole("navigation", { name: navigationName });
  const cart = page.getByRole("button", { name: "ดูตะกร้า / ชำระเงิน" });
  await expect(nav.getByRole("link", { name: "หน้าหลัก" })).toHaveAttribute("aria-current", "page");
  await nav.getByRole("link", { name: "POS", exact: true }).click();
  await expect(page).toHaveURL("/pos");
  await expect(nav.getByRole("link", { name: "POS", exact: true })).toHaveAttribute("aria-current", "page");
  for (const viewport of [{ width: 740, height: 360 }, { width: 568, height: 360 }, { width: 500, height: 400 }, { width: 320, height: 600 }]) {
    await page.setViewportSize(viewport);
    await expect(cart).toBeInViewport({ ratio: 1 });
    await expect(nav).toBeInViewport({ ratio: 1 });
    const [cartBox, navBox, curveBox] = await Promise.all([cart.boundingBox(), nav.boundingBox(), nav.locator(".bottom-nav-curve").boundingBox()]);
    expect(cartBox!.y + cartBox!.height).toBeLessThanOrEqual(navBox!.y);
    expect(cartBox!.x >= curveBox!.x + curveBox!.width || cartBox!.y + cartBox!.height <= curveBox!.y + 1,
      `Cart clears the raised navigation at ${viewport.width}×${viewport.height}`).toBe(true);
  }
  await cart.click();
  const drawer = page.getByRole("dialog", { name: "ตะกร้าสินค้า" });
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(cart).toBeFocused();

  await nav.getByRole("link", { name: "หน้าหลัก" }).press("Enter");
  const hubLinks = page.getByRole("main").getByRole("link");
  await expect(hubLinks).toHaveCount(cashierRoutes.length);
  await expect(nav.getByRole("link")).toHaveCount(3);
  for (const route of cashierRoutes) {
    await expect(page.getByRole("main").locator(`a[href="${route}"]`)).toBeVisible();
  }
  for (const route of managerRoutes) {
    await expect(page.locator(`a[href="${route}"]`)).toHaveCount(0);
  }

  for (const route of managerRoutes) {
    await page.goto(route);
    await expect(page).toHaveURL("/pos");
  }

  await page.getByLabel("บัญชีผู้ใช้").click();
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page).toHaveURL("/login");
  await page.goto("/");
  await expect(page).toHaveURL("/login");
});

test("cashier drafts a pickup and manager cancels it without inventory or sale writes", async ({ page }) => {
  test.skip(!ordersEnabled, "Requires BAKERY_ORDERS_ENABLED=true.");
  const testDbUrl = process.env.TEST_DATABASE_URL;
  if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") throw new Error("Requires isolated ddpos_test.");
  await page.setViewportSize({ width: 820, height: 1180 });
  const { prisma, close } = createCliDb(testDbUrl);
  try {
    await signIn(page, "CASHIER");
    const sku = `ORDER-${randomUUID().slice(0, 8)}`;
    const product = await prisma.product.create({
      data: { sku, name: "เค้กสำหรับทดสอบ", priceMinor: 1200, categoryMaster: { create: { name: sku } } },
    });
    const before = await prisma.sale.count();
    await page.getByRole("main").getByRole("link", { name: "คำสั่งซื้อ", exact: true }).click();
    await expect(page).toHaveURL("/orders");
    await page.getByLabel("ชื่อสินค้าหรือ SKU").fill(sku);
    await page.getByRole("button", { name: "ค้นหาสินค้า", exact: true }).click();
    await page.getByRole("button", { name: `เพิ่ม ${sku}` }).click();
    await page.getByLabel(`จำนวน ${sku}`).fill("3");
    const pickupDay = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    await page.getByLabel("เวลานัดรับ (กรุงเทพฯ)").fill(`${pickupDay}T15:00`);
    await page.getByRole("button", { name: "บันทึกฉบับร่าง", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "บันทึกฉบับร่างแล้ว" })).toBeVisible();

    const order = await prisma.order.findFirstOrThrow({ where: { items: { some: { productId: product.id } } } });
    const detail = page.getByRole("region", { name: "รายละเอียดคำสั่งซื้อ" });
    await expect(detail.getByRole("heading", { name: order.orderNo })).toBeVisible();
    expect(order).toMatchObject({ status: "PENDING", saleId: null, pickupAt: new Date(`${pickupDay}T08:00:00Z`) });
    await expect(detail.getByRole("button", { name: "ยกเลิกฉบับร่าง" })).toHaveCount(0);
    await page.getByLabel("บัญชีผู้ใช้").click();
    await page.getByRole("button", { name: "ออกจากระบบ" }).click();
    await expect(page).toHaveURL("/login");

    await signIn(page, "MANAGER");
    await page.goto(`/orders?order=${order.id}`);
    await detail.getByRole("button", { name: "ยกเลิกฉบับร่าง" }).click();
    const dialog = page.getByRole("dialog", { name: "ยกเลิกฉบับร่าง" });
    await dialog.getByRole("button", { name: "ยืนยันยกเลิก" }).click();
    await expect(detail.getByText("ยกเลิกแล้ว", { exact: true })).toBeVisible();
    expect(await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "CANCELLED", saleId: null });
    expect(await prisma.stockReservation.count({ where: { orderId: order.id } })).toBe(0);
    expect(await prisma.inventoryMovement.count({ where: { productId: product.id } })).toBe(0);
    expect(await prisma.sale.count()).toBe(before);
  } finally {
    await close();
  }
});

test("top bar searches real data, saves branch context and persists scoped notification reads", async ({ page }) => {
  const testDbUrl = process.env.TEST_DATABASE_URL;
  if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") throw new Error("Requires isolated ddpos_test.");
  const { prisma, close } = createCliDb(testDbUrl);
  const suffix = randomUUID().slice(0, 8);
  const branch = `สาขาทดสอบ ${suffix}`;
  const sku = `HEADER-${suffix}`;
  const hiddenSku = `INACTIVE-${suffix}`;
  const managerInvoice = `MGR-${suffix}`;
  const initialStore = await prisma.storeSettings.findUnique({ where: { id: "default" } });
  const header = page.getByRole("banner");

  try {
    expect((await page.request.get("/api/global-search?q=pos")).status()).toBe(401);
    expect((await page.request.get("/api/notifications")).status()).toBe(401);
    expect((await page.request.post("/api/notifications", { data: { id: suffix } })).status()).toBe(401);
    const manager = await signIn(page, "MANAGER");
    const category = await prisma.category.create({ data: { name: `Header ${suffix}` } });
    for (const [productSku, active] of [[sku, true], [hiddenSku, false]] as const) {
      await prisma.product.create({ data: {
        sku: productSku, name: productSku, categoryId: category.id, active, priceMinor: 7500, stockQty: 5,
        inventoryMovements: { create: { delta: 5, reason: "OPENING_STOCK", actorId: manager.id } },
      } });
    }
    await prisma.sale.create({ data: {
      invoiceNo: managerInvoice, requestId: suffix, requestFingerprint: suffix, cashierId: manager.id,
      cashierNameSnapshot: manager.username, storeSnapshot: {}, totalMinor: 7500,
    } });
    const receivingEvent = await prisma.auditLog.create({ data: {
      actorId: manager.id, action: "STOCK_RECEIPT_POSTED", entityType: "StockReceipt", entityId: suffix,
    } });

    await page.goto("/settings");
    await page.getByLabel("ชื่อสาขา").fill(branch);
    await page.getByRole("button", { name: "Save Store Settings" }).click();
    await expect(header.getByText(branch, { exact: true })).toBeVisible();
    await page.reload();
    await expect(header.getByText(branch, { exact: true })).toBeVisible();

    await header.getByRole("button", { name: "ค้นหาทั่วระบบ", exact: true }).click();
    const search = page.getByRole("dialog", { name: "ค้นหาทั่วระบบ" });
    const input = search.getByRole("searchbox");
    await expect(input).toBeFocused();
    await input.fill(managerInvoice);
    await expect(search.getByRole("link", { name: managerInvoice })).toBeVisible();
    await input.press("Enter");
    await expect(page).toHaveURL(`/transactions?invoice=${managerInvoice}`);

    const bell = header.getByRole("button", { name: /การแจ้งเตือน/ });
    await expect(bell).toHaveAccessibleName(/ยังไม่อ่าน/);
    const unreadBadge = bell.locator("[data-notification-count]");
    const unreadBefore = Number(await unreadBadge.textContent());
    await bell.click();
    const notifications = page.getByRole("dialog", { name: "การแจ้งเตือน" });
    await expect(bell).toHaveAttribute("aria-expanded", "true");
    const bellBox = await bell.boundingBox();
    const panelBox = await notifications.boundingBox();
    expect(panelBox!.y).toBeGreaterThanOrEqual(bellBox!.y + bellBox!.height);
    const markRead = notifications.getByRole("button", { name: /ทำเครื่องหมายว่าอ่านแล้ว บันทึกรับสินค้าเข้าสต็อกแล้ว/ }).first();
    await markRead.click();
    await expect.poll(() => prisma.notificationRead.findUnique({ where: { userId_auditId: { userId: manager.id, auditId: receivingEvent.id } } })).not.toBeNull();
    if (unreadBefore === 1) await expect(unreadBadge).toHaveCount(0);
    else await expect(unreadBadge).toHaveText(String(unreadBefore - 1));
    await page.reload();
    await bell.click();
    await expect(notifications.getByRole("link", { name: /บันทึกรับสินค้าเข้าสต็อกแล้ว/ }).first()).toBeVisible();
    const persisted = await (await page.request.get("/api/notifications")).json();
    expect(persisted.find((item: { id: string }) => item.id === receivingEvent.id)?.read).toBe(true);
    await page.keyboard.press("Escape");
    await expect(notifications).toBeHidden();
    await expect(bell).toBeFocused();
    await header.getByLabel("บัญชีผู้ใช้").click();
    await header.getByRole("button", { name: "ออกจากระบบ" }).click();
    await expect(page).toHaveURL("/login");

    await page.setViewportSize({ width: 320, height: 600 });
    const cashier = await signIn(page, "CASHIER");
    await bell.click();
    await expect(notifications.getByText("ยังไม่มีการแจ้งเตือน")).toBeVisible();
    await expect(unreadBadge).toHaveCount(0);
    await bell.click();
    const shiftEvent = await prisma.auditLog.create({ data: {
      actorId: cashier.id, action: "SHIFT_OPENED", entityType: "Shift", entityId: suffix,
    } });
    const restrictedResults = await (await page.request.get(`/api/global-search?q=${suffix}`)).json();
    expect(restrictedResults.products.map((item: { detail: string }) => item.detail)).toEqual([sku]);
    expect(restrictedResults.sales).toEqual([]);
    expect((await page.request.post("/api/notifications", { data: { id: receivingEvent.id } })).status()).toBe(404);
    const scopedNotifications = await (await page.request.get("/api/notifications")).json();
    expect(scopedNotifications.map((item: { id: string }) => item.id)).toEqual([shiftEvent.id]);
    await expect(header.evaluate((element) => element.scrollWidth - element.clientWidth)).resolves.toBeLessThanOrEqual(1);
    await bell.click();
    const shiftLink = notifications.getByRole("link", { name: /เปิดกะแคชเชียร์แล้ว/ });
    await expect(shiftLink).toBeVisible();
    await expect(unreadBadge).toHaveText("1");
    const mobileBox = await notifications.boundingBox();
    expect(mobileBox!.x).toBeGreaterThanOrEqual(0);
    expect(mobileBox!.x + mobileBox!.width).toBeLessThanOrEqual(320);
    await header.getByText("Marvelle POS", { exact: true }).click();
    await expect(notifications).toBeHidden();
    await bell.click();
    await shiftLink.click();
    await expect(page).toHaveURL("/shifts");
    await expect(notifications).toBeHidden();
    await header.getByRole("button", { name: "ค้นหาทั่วระบบ", exact: true }).click();
    await input.fill(sku);
    await search.getByRole("link", { name: new RegExp(sku) }).click();
    await expect(page).toHaveURL(`/pos?search=${sku}`);
    await expect(page.getByRole("main").getByRole("heading", { name: sku })).toBeVisible();
  } finally {
    try {
      await prisma.storeSettings.updateMany({ where: { id: "default", branchName: branch }, data: { branchName: initialStore?.branchName ?? "" } });
    } finally {
      await close();
    }
  }
});

test("manager posts a measured opening lot and publishes a scaled recipe", async ({ page }) => {
  test.skip(!bakery, "Run with BAKERY_INGREDIENTS_ENABLED=true in the isolated test environment.");
  await page.setViewportSize({ width: 820, height: 1180 });
  await signIn(page, "MANAGER");
  const db = createCliDb(process.env.TEST_DATABASE_URL!);
  const code = "F-" + randomUUID().slice(0, 8);
  try {
    const product = await db.prisma.product.create({
      data: { sku: code, name: code, priceMinor: 1200, categoryMaster: { create: { name: code } } },
    });
    await page.goto("/ingredients");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog");
    await button("เพิ่มวัตถุดิบ").click();
    await dialog.getByLabel("รหัสวัตถุดิบ").fill(code);
    await dialog.getByLabel("ชื่อวัตถุดิบ").fill("แป้งทดสอบ");
    await dialog.getByLabel("หน่วยพื้นฐาน").selectOption("G");
    await button("บันทึกวัตถุดิบ").click();
    await expect(dialog).toBeHidden();
    await page.getByLabel("ค้นหาวัตถุดิบ").fill(code);
    await expect(button("ตรวจล็อตและยอด")).toHaveCount(1);
    const ingredient = await db.prisma.ingredient.findUniqueOrThrow({ where: { code } });
    await button("สร้างเอกสารรับวัตถุดิบ").click();
    await dialog.getByLabel("ประเภทเอกสาร").selectOption("opening");
    await dialog.getByRole("combobox", { name: "วัตถุดิบ" }).selectOption(ingredient.id);
    await dialog.getByLabel(/^จำนวน/).fill("180.125");
    await dialog.getByLabel(/ต้นทุนรวมรายการ/).fill("12.34");
    await dialog.getByLabel(/ล็อตผู้จำหน่าย/).fill(code);
    await dialog.getByLabel(/วันหมดอายุ/).fill("2030-03-01");
    await button("บันทึกฉบับร่าง").click();
    await expect(dialog).toBeHidden();
    const document = page.locator("li").filter({ hasText: code });
    await document.getByRole("button", { name: "รับเข้าสต็อก" }).click();
    await button("ยืนยันรับเข้า").click();
    await expect(dialog).toBeHidden();
    await button("ตรวจล็อตและยอด").click();
    await expect(dialog).toContainText("ยอดคงเหลือ ล็อต และรายการเคลื่อนไหวตรงกัน");
    await expect(dialog).toContainText("180.125");
    await expect(dialog).toContainText("12.34");
    await expect(dialog).toContainText("2030-03-01");
    await page.goto("/recipes?product=" + product.id);
    await button("สร้างสูตร").click();
    await page.getByLabel(/จำนวนผลผลิตต่อสูตร/).fill("30");
    await page.getByRole("combobox", { name: "วัตถุดิบ 1" }).selectOption(ingredient.id);
    await page.getByLabel(/^ปริมาณ 1/).fill("180.125");
    await button("เผยแพร่เวอร์ชัน 1").click();
    await page.getByLabel(/จำนวนผลผลิตที่ต้องการ/).fill("60");
    await expect(page.getByRole("cell", { name: "360.25" })).toBeVisible();
    const versions = page.getByRole("combobox", { name: "เวอร์ชันสูตร" });
    const original = await versions.inputValue();
    await button("สร้างเวอร์ชันใหม่").click();
    await page.getByLabel(/^ปริมาณ 1/).fill("195");
    await button("เผยแพร่เวอร์ชัน 2").click();
    await expect(versions.getByRole("option")).toHaveCount(2);
    await versions.selectOption(original);
    await expect(page.getByRole("row").filter({ hasText: code })).toContainText("180.125");
    expect(await db.prisma.ingredientMovement.count({ where: { ingredientId: ingredient.id } })).toBe(1);
  } finally {
    await db.close();
  }
});
