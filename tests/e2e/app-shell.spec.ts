import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { hashPassword } from "../../lib/server/password";
import { createCliDb } from "../../prisma/cli-db";

const cashierRoutes = ["/pos", "/shifts", "/transactions"];
const managerRoutes = ["/receiving", "/products", "/dashboard", "/reports", "/promotions", "/settings"];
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
  await expect(page.getByRole("navigation", { name: navigationName })).toHaveCount(0);
  await signIn(page, "MANAGER");

  const nav = page.getByRole("navigation", { name: navigationName });
  const home = nav.getByRole("link", { name: "หน้าหลัก" });
  const main = page.getByRole("main");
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
  await expect(main.getByRole("link")).toHaveCount(9);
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
    if (["/pos", "/transactions", "/dashboard", "/settings"].includes(route)) {
      await expect(nav.locator('[aria-current="page"]')).toHaveAttribute("href", route);
    } else {
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(0);
    }
    await home.click();
  }

  const layouts = [
    { viewport: { width: 320, height: 600 }, curveWidth: 108, posSize: 42 },
    { viewport: { width: 568, height: 360 }, curveWidth: 108, posSize: 42 },
    { viewport: { width: 768, height: 900 }, curveWidth: 108, posSize: 42 },
    { viewport: { width: 1024, height: 480 }, curveWidth: 108, posSize: 42 },
    { viewport: { width: 1280, height: 720 }, curveWidth: 108, posSize: 42 },
    { viewport: { width: 1366, height: 768 }, curveWidth: 108, posSize: 42 },
    { viewport: { width: 1440, height: 900 }, curveWidth: 210, posSize: 82 },
    { viewport: { width: 1920, height: 720 }, curveWidth: 108, posSize: 42 },
    { viewport: { width: 1920, height: 1080 }, curveWidth: 300, posSize: 116 },
  ];
  for (const { viewport, curveWidth, posSize } of layouts) {
    await page.setViewportSize(viewport);
    await expect(nav).toBeInViewport({ ratio: 1 });
    await expect.poll(() => main.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    const curve = nav.locator(".bottom-nav-curve");
    const posButton = nav.getByRole("link", { name: "POS", exact: true }).locator(".bottom-nav-pos-button");
    await expect(nav).toHaveCSS("padding-top", "0px");
    await expect(curve).toHaveCSS("width", `${curveWidth}px`);
    await expect(posButton).toHaveCSS("width", `${posSize}px`);
    await expect(posButton).toBeInViewport({ ratio: 1 });
    const [workspace, bar, button, curveBox] = await Promise.all([main.boundingBox(), nav.boundingBox(), posButton.boundingBox(), curve.boundingBox()]);
    expect(workspace!.y + workspace!.height).toBeCloseTo(bar!.y, 0);
    expect(button!.x + button!.width / 2).toBeCloseTo(viewport.width / 2, 0);
    expect(curveBox!.y).toBeCloseTo(bar!.y - curveWidth / 5, 0);
    expect(button!.y).toBeGreaterThanOrEqual(curveBox!.y);
    expect(button!.y).toBeLessThan(bar!.y);
    const edgesAreReachable = await main.evaluate((element, { width, y }) =>
      [24, width - 24].every((x) => element.contains(document.elementFromPoint(x, y))),
      { width: viewport.width, y: bar!.y - 2 },
    );
    expect(edgesAreReachable).toBe(true);
    if (viewport.width >= 1024) {
      await expect(page.getByRole("banner")).toBeInViewport({ ratio: 1 });
      const desktopLayout = await main.evaluate((element) => {
        const primary = [...element.querySelectorAll('section[aria-label="เมนูใช้งานหลัก"] a')];
        const secondary = [...element.querySelectorAll('section[aria-label="เมนูรอง"] a')];
        const rows = new Map<number, number>();
        for (const link of secondary) {
          const top = Math.round(link.getBoundingClientRect().top);
          rows.set(top, (rows.get(top) ?? 0) + 1);
        }
        return {
          mainOverflow: element.scrollHeight - element.clientHeight,
          documentOverflow: document.documentElement.scrollHeight - window.innerHeight,
          horizontalOverflow: document.documentElement.scrollWidth - window.innerWidth,
          primaryRows: new Set(primary.map((link) => Math.round(link.getBoundingClientRect().top))).size,
          rows: [...rows.values()],
          columnsAligned: secondary.slice(4).every((link, index) =>
            Math.abs(link.getBoundingClientRect().left - secondary[index].getBoundingClientRect().left) < 1,
          ),
          lastLinkBottom: Math.max(...secondary.map((link) => link.getBoundingClientRect().bottom)),
        };
      });
      expect(desktopLayout.mainOverflow).toBeLessThanOrEqual(1);
      expect(desktopLayout.documentOverflow).toBeLessThanOrEqual(1);
      expect(desktopLayout.horizontalOverflow).toBeLessThanOrEqual(1);
      expect(desktopLayout.primaryRows).toBe(1);
      expect(desktopLayout.rows).toEqual([4, 3]);
      expect(desktopLayout.columnsAligned).toBe(true);
      expect(desktopLayout.lastLinkBottom).toBeLessThanOrEqual(curveBox!.y + 1);
    }
    await page.screenshot({ path: testInfo.outputPath(`home-${viewport.width}x${viewport.height}.png`) });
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
  await expect(nav.getByRole("link", { name: "ประวัติการขาย" })).toBeFocused();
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
  for (const viewport of [{ width: 740, height: 360 }, { width: 568, height: 360 }, { width: 320, height: 600 }]) {
    await page.setViewportSize(viewport);
    await expect(cart).toBeInViewport({ ratio: 1 });
    await expect(nav).toBeInViewport({ ratio: 1 });
    const [cartBox, navBox, curveBox] = await Promise.all([cart.boundingBox(), nav.boundingBox(), nav.locator(".bottom-nav-curve").boundingBox()]);
    expect(cartBox!.y + cartBox!.height).toBeLessThanOrEqual(navBox!.y);
    expect(cartBox!.x >= curveBox!.x + curveBox!.width || cartBox!.y + cartBox!.height <= curveBox!.y + 1).toBe(true);
  }
  await cart.click();
  const drawer = page.getByRole("dialog", { name: "ตะกร้าสินค้า" });
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(cart).toBeFocused();

  await nav.getByRole("link", { name: "หน้าหลัก" }).press("Enter");
  const hubLinks = page.getByRole("main").getByRole("link");
  await expect(hubLinks).toHaveCount(3);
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
      await prisma.product.create({ data: { sku: productSku, name: productSku, categoryId: category.id, active, priceMinor: 7500, stockQty: 5 } });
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
    await bell.click();
    const notifications = page.getByRole("dialog", { name: "การแจ้งเตือน" });
    const markRead = notifications.getByRole("button", { name: /ทำเครื่องหมายว่าอ่านแล้ว บันทึกรับสินค้าเข้าสต็อกแล้ว/ }).first();
    await markRead.click();
    await expect.poll(() => prisma.notificationRead.findUnique({ where: { userId_auditId: { userId: manager.id, auditId: receivingEvent.id } } })).not.toBeNull();
    await page.reload();
    await bell.click();
    await expect(notifications.getByRole("link", { name: /บันทึกรับสินค้าเข้าสต็อกแล้ว/ }).first()).toBeVisible();
    const persisted = await (await page.request.get("/api/notifications")).json();
    expect(persisted.find((item: { id: string }) => item.id === receivingEvent.id)?.read).toBe(true);
    await page.keyboard.press("Escape");
    await header.getByLabel("บัญชีผู้ใช้").click();
    await header.getByRole("button", { name: "ออกจากระบบ" }).click();
    await expect(page).toHaveURL("/login");

    await page.setViewportSize({ width: 320, height: 600 });
    const cashier = await signIn(page, "CASHIER");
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
