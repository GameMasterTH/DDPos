import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { hashPassword } from "../../lib/server/password";
import { createCliDb } from "../../prisma/cli-db";

test("Dashboard ranges and responsive navigation remain accessible", async ({ page }) => {
  const testDbUrl = process.env.TEST_DATABASE_URL;
  if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") throw new Error("Requires isolated ddpos_test.");
  const db = createCliDb(testDbUrl);
  const username = "shell_" + randomUUID().slice(0, 8);
  const password = "ShellTest123!";
  try {
    await db.prisma.user.create({ data: { username, passwordHash: await hashPassword(password), role: "MANAGER" } });
    await page.goto("/login");
    await page.locator('input[name="username"]').fill(username);
    await page.locator('input[name="password"]').fill(password);
    await page.locator('button[type="submit"]').click();
    await expect(page).not.toHaveURL(/\/login$/);
    await page.goto("/dashboard");
    const range = page.getByRole("group", { name: "เลือกช่วงเวลายอดขาย" });
    for (const label of ["7 วัน", "30 วัน", "วันนี้"]) {
      const button = range.getByRole("button", { name: label, exact: true });
      await button.click();
      await expect(button).toHaveAttribute("aria-pressed", "true");
      await expect(range.getByRole("button", { pressed: true })).toHaveCount(1);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    const openMenu = page.getByRole("button", { name: "เปิดเมนูนำทาง" });
    await openMenu.click();
    const dialog = page.getByRole("dialog", { name: "เมนูนำทาง" });
    const closeMenu = dialog.getByRole("button", { name: "ปิดเมนูนำทาง" });
    await expect(closeMenu).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(dialog.getByRole("button", { name: "ออกจากระบบ" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(closeMenu).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(openMenu).toBeFocused();

    await openMenu.click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(dialog).toHaveCount(0);
    await expect(range.getByRole("button", { name: "30 วัน" })).toBeEnabled();
  } finally {
    await db.close();
  }
});
