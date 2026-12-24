import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { hashPassword } from "../../lib/server/password";
import {
  createIngredient,
  createIngredientReceiptDraft,
  postIngredientReceipt,
} from "../../modules/ingredients/service";
import { createProduct } from "../../modules/products/service";
import { publishRecipe } from "../../modules/recipes/service";
import { createCliDb } from "../../prisma/cli-db";
import { createCategoryFixture } from "../integration/fixtures";
import { checkoutSale } from "../../modules/sales/service";

const productionEnabled = process.env.BAKERY_INGREDIENTS_ENABLED === "true"
  && process.env.BAKERY_PRODUCTION_ENABLED === "true";

test("manager can plan and start a batch across lots and complete only after valuation activation", async ({ page }) => {
  test.skip(!productionEnabled, "Requires both bakery ingredients and production flags in the isolated environment.");
  const testDbUrl = process.env.TEST_DATABASE_URL;
  if (!testDbUrl || new URL(testDbUrl).pathname !== "/ddpos_test") {
    throw new Error("Production E2E requires isolated TEST_DATABASE_URL for ddpos_test.");
  }

  const { prisma, pool, close } = createCliDb(testDbUrl);
  const reset = () => prisma.$executeRaw`TRUNCATE TABLE "Ingredient", "Product", "Category", "User",
    "AuditLog", "StoreSettings", "Promotion", "Supplier" RESTART IDENTITY CASCADE`;
  let isolated = false;
  try {
    const { rows: [target] } = await pool.query<{ name: string }>("SELECT current_database() AS name");
    expect(target.name).toBe("ddpos_test");
    isolated = true;
    await reset();

    const suffix = randomUUID().slice(0, 8);
    const username = `production_${suffix}`;
    const password = "ProductionTest123!";
    const manager = await prisma.user.create({
      data: { username, passwordHash: await hashPassword(password), role: "MANAGER", active: true },
      select: { id: true, username: true, role: true },
    });
    const categoryId = await createCategoryFixture(prisma, `ขนมทดสอบ ${suffix}`);
    const product = await createProduct(prisma, manager, {
      name: `บราวนี่ทดสอบ ${suffix}`, sku: `BROWNIE-${suffix}`, categoryId,
      priceMinor: 4500, openingStock: 0, unitName: "ชิ้น",
    });
    const ingredient = await createIngredient(prisma, manager, {
      name: `แป้งทดสอบ ${suffix}`, code: `FLOUR-${suffix}`, baseUnit: "G", lowStockThreshold: "0",
    });
    const supplierLotA = `FLOUR-A-${suffix}`;
    const supplierLotB = `FLOUR-B-${suffix}`;
    const draft = await createIngredientReceiptDraft(prisma, manager, {
      requestId: randomUUID(),
      opening: true,
      supplierId: null,
      items: [
        { ingredientId: ingredient.id, quantity: "10.025", totalCostMinor: 2005, supplierLot: supplierLotA },
        { ingredientId: ingredient.id, quantity: "8.5", totalCostMinor: 1700, supplierLot: supplierLotB },
      ],
    });
    const posted = await postIngredientReceipt(prisma, manager, { receiptId: draft.id, requestId: randomUUID() });
    const lotA = posted.items.find(({ supplierLot }) => supplierLot === supplierLotA)?.lotId;
    const lotB = posted.items.find(({ supplierLot }) => supplierLot === supplierLotB)?.lotId;
    if (!lotA || !lotB) throw new Error("Expected two opening lots without an expiry date.");
    const recipe = await publishRecipe(prisma, manager, {
      productId: product.id, previousVersion: 0, expectedYield: 30,
      items: [{ ingredientId: ingredient.id, quantity: "5.5" }],
    });

    await page.setViewportSize({ width: 820, height: 1180 });
    await page.goto("/login");
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign In" }).click();
    await expect(page).toHaveURL("/");
    await page.getByRole("main").getByRole("link", { name: /รอบผลิต/ }).click();
    await expect(page.getByRole("heading", { name: "การผลิต", exact: true })).toBeVisible();

    const plan = page.getByRole("form", { name: "วางแผนการผลิต" });
    await plan.getByLabel("สูตรและเวอร์ชัน").selectOption(recipe.id);
    await plan.getByLabel(/^ผลผลิตตามแผน/).fill("30");
    await expect(plan.getByRole("list", { name: "วัตถุดิบตามแผน" })).toContainText("5.5 กรัม");
    await plan.getByRole("button", { name: "สร้างแผนผลิต" }).click();
    await expect(page.getByRole("status").filter({ hasText: "สร้างแผนผลิตแล้ว" })).toBeVisible();

    const batch = await prisma.productionBatch.findFirstOrThrow({ where: { recipeId: recipe.id } });
    expect(batch).toMatchObject({ status: "PLANNED", plannedYield: 30, actualYield: null });
    const details = page.getByRole("region", { name: "รายละเอียดรอบผลิต" });
    await expect(details).toContainText(batch.id);
    const start = details.getByRole("form", { name: "เริ่มผลิต" });
    const firstLot = start.getByRole("combobox", { name: /^ล็อต 1/ });
    await expect(firstLot.locator("option").filter({ hasText: supplierLotA })).toContainText("เหลือ 10.025 กรัม");
    await firstLot.selectOption(lotA);
    await start.getByLabel(/^ใช้จริง 1/).fill("3.125");
    await start.getByRole("button", { name: "เพิ่มล็อต", exact: true }).click();
    await start.getByRole("combobox", { name: /^ล็อต 2/ }).selectOption(lotB);
    await start.getByLabel(/^ใช้จริง 2/).fill("2.375");
    await start.getByRole("button", { name: "ยืนยันเริ่มผลิต" }).click();
    await expect(page.getByRole("status").filter({ hasText: "เริ่มผลิตและตัดวัตถุดิบแล้ว" })).toBeVisible();
    await expect(details).toContainText("ใช้จริง 5.5 กรัม");
    await expect(details).toContainText(supplierLotA);
    await expect(details).toContainText(supplierLotB);
    await expect(details).toContainText("฿11.00");

    const complete = details.getByRole("form", { name: "ปิดรอบผลิต" });
    await complete.getByLabel(/^ผลผลิตที่ขายได้จริง/).fill("28");
    await complete.getByLabel(/^ของเสีย/).fill("2");
    await complete.getByRole("button", { name: "ยืนยันปิดรอบผลิต" }).click();
    await expect(complete.getByRole("alert")).toContainText("ต้องตรวจสอบยอดเปิดและเปิดใช้ต้นทุนสินค้าก่อน");
    expect(await prisma.productionBatch.findUniqueOrThrow({ where: { id: batch.id } })).toMatchObject({
      status: "IN_PROGRESS", actualYield: null, waste: null, completedAt: null, totalCostMinor: BigInt(1100),
    });
    const stock = () => prisma.product.findUniqueOrThrow({ where: { id: product.id }, select: { stockQty: true } });
    expect(await stock()).toEqual({ stockQty: 0 });
    expect(await prisma.inventoryMovement.count({ where: { batchId: batch.id } })).toBe(0);
    expect(await prisma.productionOperation.count({ where: { batchId: batch.id, action: "PRODUCTION_COMPLETED" } })).toBe(0);

    const opening = await page.context().newPage();
    await opening.goto("/production");
    await opening.getByText(/ตรวจยอดเปิดต้นทุนสินค้า/).click();
    await opening.getByLabel(/จำนวนที่ตรวจนับ/).fill("0");
    await opening.getByLabel(/มูลค่ารวม \(บาท\)/).fill("0.00");
    await opening.getByRole("checkbox").check();
    await opening.getByRole("button", { name: "ยืนยันยอดเปิดและเริ่มเก็บต้นทุนขาย" }).click();
    await expect(opening.getByText(/^เริ่มเก็บต้นทุนขาย/)).toBeVisible();
    await opening.close();
    await complete.getByRole("button", { name: "ยืนยันปิดรอบผลิต" }).click();
    await expect(page.getByRole("status").filter({ hasText: "ปิดรอบผลิตแล้ว" })).toBeVisible();
    await expect(details.getByText("28 ชิ้น", { exact: true })).toBeVisible();
    await expect(details.getByText("2 ชิ้น", { exact: true })).toBeVisible();
    await expect(complete).toHaveCount(0);

    expect(await stock()).toEqual({ stockQty: 28 });
    expect(await prisma.productionBatch.findUniqueOrThrow({ where: { id: batch.id } })).toMatchObject({
      status: "COMPLETED", actualYield: 28, waste: 2, totalCostMinor: BigInt(1100),
    });
    expect(await prisma.productValuation.findUniqueOrThrow({ where: { productId: product.id } }))
      .toMatchObject({ totalValueMinor: BigInt(1100) });
    expect(await prisma.inventoryMovement.findMany({ where: { batchId: batch.id } })).toMatchObject([
      { productId: product.id, delta: 28, reason: "PRODUCTION_OUTPUT", valueDeltaMinor: BigInt(1100) },
    ]);
    const productionUses = await prisma.ingredientMovement.findMany({
      where: { ingredientId: ingredient.id, reason: "PRODUCTION_USE" },
      select: { lotId: true, quantityDelta: true, valueDeltaMinor: true },
    });
    expect(productionUses.map((movement) => ({
      ...movement, quantityDelta: movement.quantityDelta.toFixed(),
    }))).toEqual(expect.arrayContaining([
      { lotId: lotA, quantityDelta: "-3.125", valueDeltaMinor: -625 },
      { lotId: lotB, quantityDelta: "-2.375", valueDeltaMinor: -475 },
    ]));
    expect(productionUses).toHaveLength(2);
    const receipt = await checkoutSale(prisma, manager, {
      requestId: randomUUID(), cashReceivedMinor: 5000,
      items: [{ productId: product.id, qty: 1, expectedPriceMinor: 4500 }],
    });
    expect(await prisma.saleItem.findFirstOrThrow({ where: { saleId: receipt.saleId } }))
      .toMatchObject({ cogsMinor: BigInt(39) });
    expect(await prisma.productValuation.findUniqueOrThrow({ where: { productId: product.id } }))
      .toMatchObject({ totalValueMinor: BigInt(1061) });
  } finally {
    try { if (isolated) await reset(); } finally { await close(); }
  }
});
