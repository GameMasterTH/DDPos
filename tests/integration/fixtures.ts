import type { PrismaClient } from "@/generated/prisma/client";

export async function createCategoryFixture(
  prisma: PrismaClient,
  name: string,
): Promise<string> {
  const category = await prisma.category.create({
    data: { name },
    select: { id: true },
  });
  return category.id;
}
