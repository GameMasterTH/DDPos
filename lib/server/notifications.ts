import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { hasPermission } from "./authorization";
import { ordersEnabled } from "./bakery";
import { db } from "./db";
import type { AuthUser } from "./session";

const orderEvents = {
  ORDER_READY: "ออร์เดอร์พร้อมรับ",
  ORDER_CANCELLED: "ยกเลิกออร์เดอร์แล้ว",
  ORDER_CONFIRMED: "ยืนยันราคาออร์เดอร์แล้ว",
} as const;

const shiftEvents = {
  SHIFT_OPENED: "เปิดกะแคชเชียร์แล้ว",
  SHIFT_CLOSED: "ปิดกะแคชเชียร์แล้ว",
  SHIFT_RECONCILIATION_NOTE: "เพิ่มบันทึกตรวจยอดกะ",
} as const;

const receivingEvents = {
  STOCK_RECEIPT_POSTED: "บันทึกรับสินค้าเข้าสต็อกแล้ว",
  STOCK_RECEIPT_CANCELLED: "ยกเลิกเอกสารรับสินค้าแล้ว",
} as const;

function visibleEvents(user: AuthUser): Prisma.AuditLogWhereInput {
  const scopes: Prisma.AuditLogWhereInput[] = [];
  if (hasPermission(user, "shifts:manage_own")) {
    scopes.push({
      entityType: "Shift",
      action: { in: Object.keys(shiftEvents) },
      ...(hasPermission(user, "shifts:view_all") ? {} : { actorId: user.id }),
    });
  }
  if (hasPermission(user, "receiving:manage")) {
    scopes.push({ entityType: "StockReceipt", action: { in: Object.keys(receivingEvents) } });
  }
  if (ordersEnabled() && hasPermission(user, "orders:manage")) {
    scopes.push({ entityType: "Order", action: { in: Object.keys(orderEvents) },
      ...(hasPermission(user, "orders:cancel") ? {} : { actorId: user.id }) });
  }
  return { OR: scopes };
}

export async function listNotifications(user: AuthUser) {
  const rows = await db.auditLog.findMany({
    where: visibleEvents(user),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 20,
    select: {
      id: true, entityId: true, action: true, entityType: true, createdAt: true,
      actor: { select: { username: true } },
      notificationReads: { where: { userId: user.id }, select: { auditId: true } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    kind: notificationKind(row.action),
    title: row.entityType === "Order" ? orderEvents[row.action as keyof typeof orderEvents]
      : row.entityType === "Shift"
      ? shiftEvents[row.action as keyof typeof shiftEvents]
      : receivingEvents[row.action as keyof typeof receivingEvents],
    href: row.entityType === "Order" ? "/orders?order=" + encodeURIComponent(row.entityId)
      : row.entityType === "Shift" ? "/shifts" : "/receiving",
    actorName: row.actor.username,
    createdAt: row.createdAt.toISOString(),
    read: row.notificationReads.length > 0,
  }));
}

function notificationKind(action: string): "alert" | "message" | "success" {
  if (action === "STOCK_RECEIPT_CANCELLED" || action === "ORDER_CANCELLED") return "alert";
  if (action === "SHIFT_RECONCILIATION_NOTE") return "message";
  return "success";
}

export type NotificationItem = Awaited<ReturnType<typeof listNotifications>>[number];

export async function markNotificationRead(user: AuthUser, auditId: string): Promise<boolean> {
  const event = await db.auditLog.findFirst({ where: { id: auditId, ...visibleEvents(user) }, select: { id: true } });
  if (!event) return false;

  await db.notificationRead.createMany({ data: [{ userId: user.id, auditId: event.id }], skipDuplicates: true });
  return true;
}
