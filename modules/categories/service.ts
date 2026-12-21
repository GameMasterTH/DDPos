import { z } from "zod";
import type { Category, PrismaClient, Prisma } from "@/generated/prisma/client";
import { assertPermission } from "@/lib/server/authorization";
import { AppError } from "@/lib/server/errors";
import type { AuthUser } from "@/lib/server/session";

export type CategoryDTO = Category;
type Actor = AuthUser | null | undefined;

const idSchema = z.string().trim().min(1).max(128);
const statusSchema = z.object({ id: idSchema, active: z.boolean() });
const categorySchema = z.object({
  id: idSchema.optional(),
  name: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u),
  parentId: idSchema.nullable(),
  description: z.string().trim().max(1000).nullable(),
  color: z.enum([
    "red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal",
    "cyan", "sky", "blue", "indigo", "violet", "purple", "fuchsia", "pink", "rose",
  ]).nullable(),
  active: z.boolean(),
});

export type CategoryInput = z.input<typeof categorySchema>;
export type CategoryStatusInput = z.input<typeof statusSchema>;

export async function listCategories(db: PrismaClient, actor: Actor) {
  assertPermission(actor, "products:manage");
  return db.category.findMany({ orderBy: { name: "asc" } });
}

async function audit(tx: Prisma.TransactionClient, actorId: string, category: Category, action: string) {
  const { id, name, parentId, active, color } = category;
  await tx.auditLog.create({
    data: { actorId, action, entityType: "Category", entityId: id, metadata: { name, parentId, active, color } },
  });
  return category;
}

export async function saveCategory(db: PrismaClient, actor: Actor, input: CategoryInput) {
  assertPermission(actor, "products:manage");
  const parsed = categorySchema.safeParse(input);
  if (!parsed.success) {
    throw new AppError("VALIDATION_ERROR", "ตรวจสอบชื่อหมวดหมู่ (1–80 ตัวอักษร) และรายละเอียดอีกครั้ง");
  }
  const { id, ...data } = parsed.data;
  return db.$transaction(async (tx) => {
    // Serialize hierarchy changes so concurrent reparenting cannot form a cycle.
    await tx.$executeRaw`LOCK TABLE "Category" IN SHARE ROW EXCLUSIVE MODE`;
    const rows = await tx.category.findMany({ select: { id: true, name: true, parentId: true, active: true } });
    const byId = new Map(rows.map(row => [row.id, row]));
    const existing = id ? byId.get(id) : undefined;
    if (id && !existing) throw new AppError("NOT_FOUND", "ไม่พบหมวดหมู่");
    const key = data.name.toLowerCase();
    if (existing?.name !== data.name && rows.some(row => row.id !== id && row.name.trim().toLowerCase() === key)) {
      throw new AppError("CONFLICT", "มีชื่อหมวดหมู่นี้แล้ว");
    }
    const seen = new Set(id ? [id] : []);
    let cursor = data.parentId;
    while (cursor) {
      if (seen.has(cursor)) {
        throw new AppError("VALIDATION_ERROR", "ไม่สามารถเลือกตัวเองหรือหมวดหมู่ย่อยเป็นหมวดหมู่หลักได้");
      }
      seen.add(cursor);
      const parent = byId.get(cursor);
      if (!parent || (cursor === data.parentId && !parent.active && existing?.parentId !== cursor)) {
        throw new AppError("VALIDATION_ERROR", "กรุณาเลือกหมวดหมู่หลักที่ใช้งานอยู่");
      }
      cursor = parent.parentId;
    }
    const saved = id
      ? await tx.category.update({ where: { id }, data })
      : await tx.category.create({ data });
    return audit(tx, actor.id, saved, id ? "CATEGORY_UPDATED" : "CATEGORY_CREATED");
  });
}

export async function setCategoryActive(db: PrismaClient, actor: Actor, input: CategoryStatusInput) {
  assertPermission(actor, "products:manage");
  const parsed = statusSchema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION_ERROR", "สถานะหมวดหมู่ไม่ถูกต้อง");
  const { id, active } = parsed.data;
  return db.$transaction(async (tx) => {
    const result = await tx.category.updateManyAndReturn({ where: { id }, data: { active } });
    if (!result.length) throw new AppError("NOT_FOUND", "ไม่พบหมวดหมู่");
    return audit(tx, actor.id, result[0], active ? "CATEGORY_ACTIVATED" : "CATEGORY_DEACTIVATED");
  });
}
