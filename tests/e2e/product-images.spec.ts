import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { hashPassword } from "../../lib/server/password";
import { createCliDb } from "../../prisma/cli-db";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l7sAAAAASUVORK5CYII=", "base64");

async function uploadedFiles() {
  try {
    return (await readdir(path.join(process.cwd(), "data", "uploads", "products"))).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

test("product images are saved with the product, and cancelled or rejected forms leave no new file", async ({ page }) => {
  const testDbUrl = process.env.TEST_DATABASE_URL;
  if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") throw new Error("Requires isolated ddpos_test.");
  const db = createCliDb(testDbUrl);
  const suffix = randomUUID().slice(0, 8);
  const username = "image_" + suffix;
  const password = "ImageTest123!";
  const sku = "IMG-" + suffix;
  const productName = "Image test " + suffix;
  const file = { name: "product.png", mimeType: "image/png", buffer: png };

  try {
    const anonymousResponse = await page.request.post("/api/products/upload", { multipart: { file } });
    expect(anonymousResponse.status()).toBe(401);
    await db.prisma.user.create({ data: { username, passwordHash: await hashPassword(password), role: "MANAGER" } });
    const category = await db.prisma.category.create({ data: { name: "Images " + suffix } });
    await page.goto("/login");
    await page.locator('input[name="username"]').fill(username);
    await page.locator('input[name="password"]').fill(password);
    await page.locator('button[type="submit"]').click();
    await expect(page).not.toHaveURL(/\/login$/);
    await page.goto("/products");

    const before = await uploadedFiles();
    await page.locator("main header").getByRole("button", { name: "เพิ่มสินค้า" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('input[type="file"]').setInputFiles(file);
    await expect(dialog.getByRole("img", { name: "ตัวอย่างรูปสินค้า" })).toHaveAttribute("src", /^blob:/);
    await dialog.getByRole("button", { name: "ยกเลิก", exact: true }).click();
    expect(await uploadedFiles()).toEqual(before);

    await page.locator("main header").getByRole("button", { name: "เพิ่มสินค้า" }).click();
    await dialog.getByLabel("SKU", { exact: true }).fill(sku);
    await dialog.getByLabel("ชื่อสินค้า", { exact: true }).fill(productName);
    await dialog.getByRole("combobox", { name: "หมวดหมู่" }).selectOption(category.id);
    await dialog.getByLabel("ราคา (บาท ฿)").fill("50");
    await dialog.locator('input[type="file"]').setInputFiles(file);
    await dialog.getByRole("button", { name: "บันทึก", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    const product = await db.prisma.product.findUniqueOrThrow({ where: { sku } });
    expect(product.imageUrl).toMatch(/^\/api\/products\/image\//);
    const retrieved = await page.request.get(product.imageUrl!);
    expect(retrieved.status()).toBe(200);
    expect(retrieved.headers()["content-type"]).toBe("image/png");
    expect(await retrieved.body()).toEqual(png);
    const afterSave = await uploadedFiles();
    expect(afterSave).toHaveLength(before.length + 1);

    const rejected = await page.request.post("/api/products/upload", {
      multipart: { mode: "create", product: JSON.stringify({ sku, name: productName, categoryId: category.id, priceMinor: 5000 }), file },
    });
    expect(rejected.ok()).toBe(false);
    expect((await rejected.json()).code).toBe("CONFLICT");
    expect(await uploadedFiles()).toEqual(afterSave);

    const newName = productName + " edited";
    const updated = await page.request.post("/api/products/upload", {
      multipart: { mode: "edit", product: JSON.stringify({ id: product.id, sku, name: newName, categoryId: category.id, priceMinor: 5000 }), file },
    });
    expect(updated.status()).toBe(200);
    const savedEdit = await db.prisma.product.findUniqueOrThrow({ where: { sku } });
    expect(savedEdit.name).toBe(newName);
    expect(savedEdit.imageUrl).not.toBe(product.imageUrl);
    expect((await page.request.get(savedEdit.imageUrl!)).ok()).toBe(true);
  } finally {
    await db.close();
  }
});
