import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { hashPassword } from "../../lib/server/password";
import { getBangkokDateString, getBangkokDayRange } from "../../lib/time";
import { createOrder } from "../../modules/orders/service";
import { createProduct } from "../../modules/products/service";
import { openShift } from "../../modules/shifts/service";
import { createCliDb } from "../../prisma/cli-db";
import { createCategoryFixture } from "../integration/fixtures";

const enabled = process.env.BAKERY_ORDERS_ENABLED === "true" && process.env.BAKERY_RESERVATIONS_ENABLED === "true";
const password = "PickupFixture123!";

async function signIn(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).not.toHaveURL("/login");
}

test("cashier accepts a checked quote and fulfills a late pickup after manager review", async ({ page }) => {
  test.skip(!enabled, "Requires both order and reservation flags.");
  const url = process.env.TEST_DATABASE_URL;
  if (!url || new URL(url).pathname !== "/ddpos_test") throw new Error("Requires isolated ddpos_test.");
  const { prisma, pool, close } = createCliDb(url);
  try {
    const { rows: [target] } = await pool.query<{ name: string }>("SELECT current_database() AS name");
    expect(target.name).toBe("ddpos_test");
    await page.setViewportSize({ width: 820, height: 1180 });
    const suffix = randomUUID().slice(0, 8);
    const passwordHash = await hashPassword(password);
    const manager = await prisma.user.create({
      data: { username: `pickup_mgr_${suffix}`, role: "MANAGER", passwordHash, active: true },
      select: { id: true, username: true, role: true },
    });
    const cashier = await prisma.user.create({
      data: { username: `pickup_pos_${suffix}`, role: "CASHIER", passwordHash, active: true },
      select: { id: true, username: true, role: true },
    });
    const categoryId = await createCategoryFixture(prisma, `Pickup ${suffix}`);
    const product = await createProduct(prisma, manager, {
      sku: `PICKUP-${suffix}`, name: "บราวนี่รับที่ร้าน", categoryId,
      priceMinor: 1200, openingStock: 4, openingValueMinor: 2400,
    });
    const pickupAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const { orderId } = await createOrder(prisma, cashier, {
      requestId: randomUUID(), pickupAt, items: [{ productId: product.id, qty: 2 }],
    });
    const path = `/orders?order=${orderId}`;
    const order = () => prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    const activeHold = () => prisma.stockReservation.findFirst({
      where: { orderId, status: "ACTIVE" }, select: { id: true, qty: true },
    });
    const detail = page.getByRole("region", { name: "รายละเอียดคำสั่งซื้อ" });
    const preview = detail.getByRole("region", { name: "ตรวจใบเสนอราคาก่อนยืนยัน" });

    await signIn(page, cashier.username);
    await page.goto(path);
    await detail.getByRole("button", { name: "ตรวจใบเสนอราคา", exact: true }).click();
    await expect(preview.getByText("฿24.00", { exact: true }).first()).toBeVisible();
    await prisma.product.update({ where: { id: product.id }, data: { priceMinor: 1600 } });
    await preview.getByRole("button", { name: "ยืนยันใบเสนอราคา" }).click();
    await expect(detail.getByRole("alert")).toContainText("ยอดเสนอเปลี่ยน");
    expect(await activeHold()).toBeNull();
    await detail.getByRole("button", { name: "ตรวจใบเสนอราคา", exact: true }).click();
    await expect(preview.getByText("฿32.00", { exact: true }).first()).toBeVisible();
    await preview.getByRole("button", { name: "ยืนยันใบเสนอราคา" }).click();
    await expect(detail.getByText("ยืนยันแล้ว", { exact: true })).toBeVisible();
    const hold = await activeHold();
    expect(hold?.qty).toBe(2);
    await detail.getByRole("button", { name: "ทำเครื่องหมายพร้อมรับ" }).click();
    await expect(detail.getByText("พร้อมรับ", { exact: true })).toBeVisible();
    await expect(detail.getByRole("link", { name: "เปิดกะของตนเองก่อนส่งมอบ" })).toBeVisible();

    // Make the scheduled pickup day and its quote elapse without waiting for a wall-clock boundary.
    const old = new Date(Date.now() - 3 * 86_400_000);
    await prisma.order.update({ where: { id: orderId }, data: {
      pickupAt: old, quoteExpiresAt: getBangkokDayRange(getBangkokDateString(old)).endUtcExclusive,
    } });
    await page.reload();
    await expect(detail.getByText(/เลยเวลานัดรับ ผู้จัดการ/)).toBeVisible();
    await expect(detail.getByRole("button", { name: "อนุญาตรับล่าช้า" })).toHaveCount(0);
    await expect(detail.getByRole("button", { name: "รับเงินสดและส่งมอบ" })).toHaveCount(0);
    expect(await activeHold()).toEqual(hold);

    await signIn(page, manager.username);
    await page.goto(path);
    await detail.getByRole("button", { name: "อนุญาตรับล่าช้า" }).click();
    await expect(detail.getByRole("button", { name: "ตรวจใบเสนอราคาใหม่" })).toBeVisible();
    expect(await activeHold()).toEqual(hold);

    const shift = await openShift(prisma, cashier, { requestId: randomUUID(), openingCashMinor: 2000 });
    await signIn(page, cashier.username);
    await page.goto(path);
    await detail.getByRole("button", { name: "ตรวจใบเสนอราคาใหม่" }).click();
    await preview.getByRole("button", { name: "ยืนยันใบเสนอราคา" }).click();
    await expect(detail.getByText("ยืนยันแล้ว", { exact: true })).toBeVisible();
    const requoted = await order();
    expect(requoted.quoteExpiresAt).toEqual(
      getBangkokDayRange(getBangkokDateString(requoted.lateApprovedAt!)).endUtcExclusive,
    );
    expect(await activeHold()).toMatchObject({ qty: 2 });
    expect((await activeHold())?.id).not.toBe(hold?.id);
    await detail.getByRole("button", { name: "ทำเครื่องหมายพร้อมรับ" }).click();
    await expect(detail.getByText("พร้อมรับ", { exact: true })).toBeVisible();
    await prisma.product.update({ where: { id: product.id }, data: { priceMinor: 2100 } });

    const fulfillment = detail.getByRole("form", { name: "รับเงินและส่งมอบ" });
    await fulfillment.getByLabel("เงินสดที่รับ (บาท)").fill("40.00");
    await expect(fulfillment.getByText("เงินทอน ฿8.00")).toBeVisible();
    await fulfillment.getByRole("button", { name: "รับเงินสดและส่งมอบ" }).click();
    const receipt = page.getByRole("dialog", { name: "Transaction Receipt" });
    await expect(receipt).toBeVisible();
    await receipt.getByRole("button", { name: "Close", exact: true }).click();
    await expect(detail.getByText("รับสินค้าแล้ว", { exact: true })).toBeVisible();

    const closed = await order();
    expect(closed.saleId).toBeTruthy();
    const sale = await prisma.sale.findUniqueOrThrow({
      where: { id: closed.saleId! }, include: { payment: true, items: true },
    });
    expect(sale).toMatchObject({ shiftId: shift.id, cashierId: cashier.id, totalMinor: 3200,
      payment: { method: "CASH", amountMinor: 3200, receivedMinor: 4000, changeMinor: 800 },
      items: [{ productId: product.id, qty: 2, unitPriceMinor: 1600 }],
    });
    expect(await prisma.stockReservation.count({ where: { orderId, status: "CONSUMED" } })).toBe(1);
    expect(await activeHold()).toBeNull();
    expect(await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).toMatchObject({ stockQty: 2 });
    expect(await prisma.orderOperation.count({ where: { orderId, action: "ORDER_FULFILLED" } })).toBe(1);

    await detail.getByRole("button", { name: "ดูใบเสร็จ" }).click();
    await expect(receipt.getByText("สำเนา (REPRINT)")).toBeVisible();
    await expect(receipt.getByText(sale.invoiceNo, { exact: false })).toBeVisible();
  } finally {
    await close();
  }
});

test("manager can inspect and release an existing hold while new reservations are disabled", async ({ page }) => {
  test.skip(process.env.BAKERY_ORDERS_ENABLED !== "true" || enabled, "Order recovery mode only");
  const url = process.env.TEST_DATABASE_URL;
  if (!url || new URL(url).pathname !== "/ddpos_test") throw new Error("Requires isolated ddpos_test.");
  const { prisma, pool, close } = createCliDb(url);
  try {
    expect((await pool.query("SELECT current_database() AS db")).rows[0].db).toBe("ddpos_test");
    const suffix = randomUUID().slice(0, 8);
    const manager = await prisma.user.create({
      data: { username: "recover_" + suffix, role: "MANAGER", passwordHash: await hashPassword(password) },
    });
    const product = await createProduct(prisma, manager, {
      sku: "HOLD-" + suffix, categoryId: await createCategoryFixture(prisma, suffix),
      name: "Recovery", openingStock: 30, openingValueMinor: 6000, priceMinor: 500,
    });
    const draft = await createOrder(prisma, manager, { requestId: randomUUID(),
      pickupAt: new Date(Date.now() + 86400000).toISOString(), items: [{ productId: product.id, qty: 12 }] });
    // Seed an existing hold through the domain layer, simulating a flag change after confirmation.
    const { confirmOrder } = await import("../../modules/orders/service");
    await confirmOrder(prisma, manager, { requestId: randomUUID(), orderId: draft.orderId, revision: draft.revision });
    await signIn(page, manager.username);
    await page.goto("/orders?order=" + draft.orderId);
    await expect(page.getByRole("region", { name: "สินค้าที่จัดจอง" })).toContainText(product.sku);
    await expect(page.getByRole("button", { name: "ทำเครื่องหมายพร้อมรับ" })).toHaveCount(0);
    await page.getByRole("button", { name: "ยกเลิกคำสั่งซื้อ", exact: true }).click();
    await page.getByRole("button", { name: "ยืนยันยกเลิก" }).click();
    await expect(page.getByRole("region", { name: "รายละเอียดคำสั่งซื้อ" }).getByText("ยกเลิกแล้ว", { exact: true })).toBeVisible();
    expect(await prisma.stockReservation.findMany({ where: { orderId: draft.orderId } }))
      .toMatchObject([{ qty: 12, status: "RELEASED" }]);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).toMatchObject({ stockQty: 30 });
  } finally { await close(); }
});
