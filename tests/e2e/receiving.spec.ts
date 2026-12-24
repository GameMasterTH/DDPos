import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { hashPassword } from "../../lib/server/password";
import { createCliDb } from "../../prisma/cli-db";

test("receiving matches Products navigation and preserves stock through draft, post and cancel", async ({ page }) => {
  const testDbUrl = process.env.TEST_DATABASE_URL;
  if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") throw new Error("An isolated ddpos_test database is required.");
  const db = createCliDb(testDbUrl);
  const suffix = randomUUID().slice(0, 8);
  const username = "receiving_" + suffix;
  const password = "ReceivingTest123!";
  const supplier = "แป้งทดสอบ " + suffix;
  const receipt = "RCV-" + suffix;
  const sku = "FLOUR-" + suffix;
  const openingStock = 2;

  try {
    const manager = await db.prisma.user.create({ data: { username, passwordHash: await hashPassword(password), role: "MANAGER", active: true } });
    const category = await db.prisma.category.create({ data: { name: "วัตถุดิบ " + suffix } });
    const product = await db.prisma.product.create({ data: {
      sku, name: "แป้งสาลีทดสอบ", categoryId: category.id, priceMinor: 8000, stockQty: openingStock,
      lowStockThreshold: 3, unitName: "ถุง",
      inventoryMovements: { create: { delta: openingStock, reason: "OPENING_STOCK", actorId: manager.id } },
    } });

    await page.goto("/login");
    await page.locator('input[name="username"]').fill(username);
    await page.locator('input[name="password"]').fill(password);
    await page.locator('button[type="submit"]').click();
    await expect(page).not.toHaveURL(/\/login$/);
    await page.goto("/products");
    await expect(page.getByRole("tablist")).toBeVisible();
    await page.goto("/receiving");
    await expect(page.getByRole("heading", { name: "รับสินค้าเข้า" })).toBeVisible();
    const receiptTab = page.getByRole("tab", { name: "เอกสารรับสินค้า" });
    await receiptTab.focus();
    await receiptTab.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "ผู้จำหน่าย" })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "เพิ่มผู้จำหน่าย" }).click();
    let dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("ชื่อผู้จำหน่าย")).toBeFocused();
    await dialog.getByLabel("ชื่อผู้จำหน่าย").fill(supplier);
    await dialog.getByLabel("โทรศัพท์").fill("020000001");
    await dialog.getByRole("button", { name: "บันทึกผู้จำหน่าย" }).click();
    const supplierRow = page.getByRole("row").filter({ hasText: supplier });
    await expect(supplierRow).toBeVisible();
    await supplierRow.getByRole("button", { name: "ปิดใช้งาน", exact: true }).click();
    await expect(supplierRow).toHaveCount(0);
    await page.getByRole("button", { name: "แสดงผู้จำหน่ายที่ปิดใช้งาน" }).click();
    await supplierRow.getByRole("button", { name: "เปิดใช้งาน" }).click();
    await expect(supplierRow.getByText("ใช้งานอยู่", { exact: true })).toBeVisible();

    await page.getByRole("tab", { name: "สินค้าใกล้หมด" }).click();
    const reorderRow = page.getByRole("row").filter({ hasText: sku });
    await expect(reorderRow.getByRole("cell", { name: "3 ถุง", exact: true })).toBeVisible();
    await reorderRow.getByRole("button", { name: "รับสินค้า", exact: true }).click();
    dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("combobox", { name: "สินค้า รายการ 1" })).toHaveValue(product.id);
    await dialog.getByLabel("เลขที่เอกสาร").fill(receipt);
    await dialog.getByRole("combobox", { name: "ผู้จำหน่าย", exact: true }).selectOption({ label: supplier });
    await dialog.getByRole("button", { name: "เพิ่มรายการ" }).click();
    await dialog.getByRole("button", { name: "ลบรายการ 2" }).click();
    await dialog.getByLabel("จำนวน รายการ 1").fill("3");
    await dialog.getByLabel("ต้นทุนรวม รายการ 1").fill("45.555");
    await dialog.getByRole("button", { name: "บันทึกฉบับร่าง" }).click();
    await expect(dialog.getByRole("alert")).toContainText("กรุณาระบุต้นทุนเป็นเงินบาท");
    await dialog.getByLabel("ต้นทุนรวม รายการ 1").fill("100.00");
    await dialog.getByRole("button", { name: "บันทึกฉบับร่าง" }).click();

    const receiptRow = page.getByRole("row").filter({ hasText: receipt });
    await expect(receiptRow.getByText("ฉบับร่าง", { exact: true })).toBeVisible();
    await expect(receiptRow.getByText("รวม ฿100.00", { exact: true })).toBeVisible();
    const stock = () => db.prisma.product.findUniqueOrThrow({ where: { id: product.id }, select: { stockQty: true, priceMinor: true } });
    expect(await stock()).toEqual({ stockQty: 2, priceMinor: 8000 });
    const search = page.getByRole("textbox", { name: "ค้นหาเอกสารรับสินค้า" });
    await search.fill("ไม่มีรายการนี้");
    await expect(page.getByText("ไม่พบรายการที่ตรงกับการค้นหาหรือตัวกรอง")).toBeVisible();
    await page.getByRole("button", { name: "ล้างคำค้นหา" }).click();
    await expect(search).toBeFocused();
    await receiptRow.getByRole("button", { name: "รับเข้าสต็อก" }).click();
    await page.getByRole("dialog").press("Escape");
    await expect(receiptRow.getByRole("button", { name: "รับเข้าสต็อก" })).toBeFocused();
    await receiptRow.getByRole("button", { name: "รับเข้าสต็อก" }).click();
    await page.getByRole("button", { name: "ยืนยันรับเข้า", exact: true }).click();
    await expect(receiptRow.getByText("รับเข้าแล้ว", { exact: true })).toBeVisible();
    await expect(receiptRow.getByText("รวม ฿100.00", { exact: true })).toBeVisible();
    await expect(receiptRow.getByText("อ่านอย่างเดียว")).toBeVisible();
    expect(await stock()).toEqual({ stockQty: 5, priceMinor: 8000 });

    const table = page.getByRole("region", { name: "ตารางเอกสารรับสินค้า" });
    await page.setViewportSize({ width: 768, height: 1024 });
    expect(await table.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(receiptRow).toBeVisible();
      expect(await table.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      expect(await page.getByRole("tablist").evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      expect(await page.locator("main").evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    }
    await page.setViewportSize({ width: 390, height: 640 });
    await page.getByRole("button", { name: "สร้างเอกสารรับสินค้า" }).click();
    dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("เลขที่เอกสาร")).toBeFocused();
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    const cancelNo = "CANCEL-" + suffix;
    await dialog.getByLabel("เลขที่เอกสาร").fill(cancelNo);
    await dialog.getByLabel("สินค้า รายการ 1").selectOption(product.id);
    await dialog.getByLabel("ต้นทุนรวม รายการ 1").fill("45.555");
    await dialog.getByRole("button", { name: "บันทึกฉบับร่าง" }).click();
    await expect(dialog.getByRole("alert")).toBeInViewport();
    await dialog.getByLabel("ต้นทุนรวม รายการ 1").clear();
    await dialog.getByRole("button", { name: "บันทึกฉบับร่าง" }).click();
    const cancelRow = page.getByRole("row").filter({ hasText: cancelNo });
    await cancelRow.getByRole("button", { name: "ยกเลิกฉบับร่าง" }).click();
    await page.getByRole("button", { name: "ยืนยันยกเลิก" }).click();
    await expect(cancelRow.getByText("ยกเลิกแล้ว", { exact: true })).toBeVisible();
    expect(await stock()).toEqual({ stockQty: 5, priceMinor: 8000 });
    await page.getByLabel("กรองสถานะเอกสาร").selectOption("CANCELLED");
    await expect(receiptRow).toHaveCount(0);
    await expect(cancelRow).toBeVisible();
    await page.getByRole("button", { name: "ล้างตัวกรอง" }).click();
    await expect(receiptRow).toBeVisible();
    await expect(page.getByLabel("กรองสถานะเอกสาร")).toHaveValue("all");
  } finally {
    await db.close();
  }
});
