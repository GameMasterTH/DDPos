import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { hashPassword } from "../../lib/server/password";
import { confirmOrder, createOrder } from "../../modules/orders/service";
import { createProduct } from "../../modules/products/service";
import { checkoutSale } from "../../modules/sales/service";
import { voidSale } from "../../modules/sales/queries";
import { activateValuation } from "../../modules/costing/activation";
import { openShift } from "../../modules/shifts/service";
import { createCliDb } from "../../prisma/cli-db";
import { createCategoryFixture } from "../integration/fixtures";

const firstDay = "2091-01-10";
const secondDay = "2091-01-11";
const reportRange = `from=${firstDay}&to=${secondDay}`;
const password = "ActivityFixture123!";

async function signIn(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).not.toHaveURL("/login");
}

test("activity reports show cross-day and cross-shift refunds, unknown COGS, and separate demand", async ({ page }) => {
  test.skip(process.env.BAKERY_RESERVATIONS_ENABLED !== "true" || process.env.BAKERY_ORDERS_ENABLED !== "true");
  const url = process.env.TEST_DATABASE_URL;
  if (!url || new URL(url).pathname !== "/ddpos_test") throw new Error("Requires isolated ddpos_test.");
  const { prisma, pool, close } = createCliDb(url);
  const reset = () => prisma.$executeRaw`TRUNCATE TABLE "Ingredient", "Product", "Category", "User",
    "AuditLog", "StoreSettings", "Promotion", "Supplier" RESTART IDENTITY CASCADE`;
  let isolated = false;
  try {
    const { rows: [target] } = await pool.query<{ name: string }>("SELECT current_database() AS name");
    expect(target.name).toBe("ddpos_test");
    isolated = true;
    await reset();
    const suffix = randomUUID().slice(0, 8);
    const passwordHash = await hashPassword(password);
    const manager = await prisma.user.create({
      data: { username: `report_mgr_${suffix}`, role: "MANAGER", passwordHash, active: true },
      select: { id: true, username: true, role: true },
    });
    const cashier = await prisma.user.create({
      data: { username: `report_pos_${suffix}`, role: "CASHIER", passwordHash, active: true },
      select: { id: true, username: true, role: true },
    });
    const categoryId = await createCategoryFixture(prisma, `Report ${suffix}`);
    const product = await createProduct(prisma, manager, {
      sku: `ACTIVITY-${suffix}`, name: "ขนมสำหรับตรวจรายงาน", categoryId,
      priceMinor: 2100, openingStock: 11,
    });
    const legacy = await checkoutSale(prisma, manager, {
      requestId: randomUUID(), cashReceivedMinor: 2100,
      items: [{ productId: product.id, qty: 1, expectedPriceMinor: 2100 }],
    });
    const other = await createProduct(prisma, manager, {
      sku: "OTHER-" + suffix, name: "Cake", categoryId, priceMinor: 6600, openingStock: 1,
    });
    await activateValuation(prisma, manager, {
      requestId: randomUUID(), verified: true, items: [
        { productId: product.id, quantity: 10, valueMinor: "25000" },
        { productId: other.id, quantity: 1, valueMinor: "2500" },
      ],
    });
    const order = await createOrder(prisma, manager, {
      requestId: randomUUID(), pickupAt: `${secondDay}T06:00:00Z`, items: [{ productId: product.id, qty: 2 }],
    });
    await confirmOrder(prisma, manager, {
      requestId: randomUUID(), orderId: order.orderId, revision: order.revision,
    });
    await createOrder(prisma, manager, {
      requestId: randomUUID(), pickupAt: `${secondDay}T06:00:00Z`, items: [{ productId: product.id, qty: 1 }],
    });

    const sellingShift = await openShift(prisma, cashier, { requestId: randomUUID(), openingCashMinor: 10000 });
    const refundShift = await openShift(prisma, manager, { requestId: randomUUID(), openingCashMinor: 10000 });
    // Anchor the two sides of a refunded sale one second apart across Bangkok midnight.
    const soldAt = new Date(`${firstDay}T16:59:59Z`);
    const refundedAt = new Date(`${firstDay}T17:00:00Z`);
    const sale = await checkoutSale(prisma, cashier, {
      requestId: randomUUID(), cashReceivedMinor: 6600,
      items: [{ productId: other.id, qty: 1, expectedPriceMinor: 6600 }],
    });
    await voidSale(prisma, manager, { saleId: sale.saleId, reason: "Verified test refund", refundConfirmed: true });
    await prisma.sale.update({ where: { id: sale.saleId }, data: {
      createdAt: soldAt, voidedAt: refundedAt, refundConfirmedAt: refundedAt,
    } });
    await prisma.sale.update({ where: { id: legacy.saleId }, data: { createdAt: refundedAt } });
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, manager.username);
    const { orderNo } = await prisma.order.findUniqueOrThrow({ where: { id: order.orderId } });
    const search = await (await page.request.get("/api/global-search?q=" + orderNo)).json();
    expect(search.orders).toEqual([{ label: orderNo, href: "/orders?order=" + order.orderId }]);
    const notices = await (await page.request.get("/api/notifications")).json();
    expect(notices).toContainEqual(expect.objectContaining({ href: "/orders?order=" + order.orderId }));
    await page.goto(`/reports?${reportRange}`);
    const activity = page.getByRole("region", { name: "ยอดขายและยอดคืนจริง" });
    await expect(activity.getByText("฿87.00", { exact: true })).toBeVisible();
    await expect(activity.getByText("฿66.00", { exact: true })).toBeVisible();
    await expect(activity.getByText("฿21.00", { exact: true })).toBeVisible();

    const days = page.getByRole("table", { name: "ยอดขายและคืนเงินรายวัน" });
    const first = days.getByRole("row").filter({ hasText: firstDay });
    const second = days.getByRole("row").filter({ hasText: secondDay });
    await expect(first.getByRole("cell")).toHaveText([new RegExp(firstDay + "$"), /฿66\.00/, /฿0\.00/, /฿66\.00/]);
    await expect(second.getByRole("cell")).toHaveText([new RegExp(secondDay + "$"), /฿21\.00/, /฿66\.00/, /-฿45\.00/]);

    const cash = page.getByRole("table", { name: "เงินสดขายและคืนตามกะ" });
    await expect(cash.getByRole("row").filter({ hasText: sellingShift.id })).toContainText("฿66.00");
    await expect(cash.getByRole("row").filter({ hasText: refundShift.id })).toContainText("-฿66.00");
    await expect(cash.getByRole("row").filter({ hasText: "ไม่ระบุกะ" })).toContainText("฿21.00");

    const costs = page.getByRole("region", { name: "ต้นทุนขายและกำไรขั้นต้น" });
    await expect(costs.getByText("ไม่ทราบต้นทุน", { exact: false }).first()).toBeVisible();
    await expect(costs.getByText("ไม่แสดง", { exact: true })).toHaveCount(2);
    const demand = page.getByRole("region", { name: "ออร์เดอร์ตามวันนัดรับ" });
    await expect(demand.getByText("ฉบับร่าง").locator("..").getByText("1", { exact: true })).toBeVisible();
    const stock = page.getByRole("table", { name: "สต็อกและยอดจองปัจจุบัน" }).getByRole("row").filter({ hasText: product.sku });
    await expect(stock.getByRole("cell")).toHaveText([new RegExp(product.sku + "$"), new RegExp(product.name + "$"), /10$/, /2$/, /8$/]);

    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "ส่งออกรายงานกิจกรรม CSV" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toContain("activity");
    const csv = await readFile(await file.path(), "utf8");
    expect(csv).toContain(`day,${secondDay},refundMinor,6600`);
    expect(csv).toContain(`cash,${refundShift.id},netMinor,-6600`);
    expect(csv).toContain("cost,sale_and_refund_lines,unknownLines,1");
    expect(csv).toContain("demand,pickup_date,pending,1");
    expect(csv).toContain("demand,pickup_date,allocated,1");
    expect(csv).toContain(`stock_now,${product.sku},reserved,2`);

    await signIn(page, cashier.username);
    expect((await page.request.get(`/api/reports/export?type=activity&${reportRange}`)).status()).toBe(403);
  } finally {
    try { if (isolated) await reset(); } finally { await close(); }
  }
});
