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
  try {
    await db.prisma.user.create({ data: { username, passwordHash: await hashPassword(password), role } });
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
}

test("manager can open every feature from Home and switch core routes from the bottom navigation", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(page).toHaveURL("/login");
  await expect(page.getByRole("navigation", { name: navigationName })).toHaveCount(0);
  await signIn(page, "MANAGER");

  const nav = page.getByRole("navigation", { name: navigationName });
  const home = nav.getByRole("link", { name: "หน้าหลัก" });
  const main = page.getByRole("main");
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

  for (const viewport of [{ width: 320, height: 600 }, { width: 768, height: 900 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    await expect(nav).toBeInViewport({ ratio: 1 });
    await expect.poll(() => main.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath(`home-${viewport.width}.png`) });
  }

  await home.focus();
  await page.keyboard.press("Tab");
  await expect(nav.getByRole("link", { name: "ประวัติการขาย" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/transactions");
  await page.goBack();
  await expect(home).toHaveAttribute("aria-current", "page");

  const header = page.getByRole("banner");
  await header.getByRole("link", { name: "จัดการกะ" }).click();
  await expect(page).toHaveURL("/shifts");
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
  await expect(cart).toBeInViewport({ ratio: 1 });
  await expect(nav).toBeInViewport({ ratio: 1 });
  const cartBox = await cart.boundingBox();
  const navBox = await nav.boundingBox();
  expect(cartBox!.y + cartBox!.height).toBeLessThanOrEqual(navBox!.y);
  await cart.click();
  const drawer = page.getByRole("dialog", { name: "ตะกร้าสินค้า" });
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(cart).toBeFocused();

  await nav.getByRole("link", { name: "หน้าหลัก" }).click();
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

  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page).toHaveURL("/login");
  await page.goto("/");
  await expect(page).toHaveURL("/login");
});
