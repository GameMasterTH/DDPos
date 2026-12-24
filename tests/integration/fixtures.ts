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

export async function activateTestValuation(prisma: PrismaClient, actor: { id: string }, productId: string) {
  const product = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
  if (product.stockQty !== 0) throw new Error("Fixture expects empty stock");
  const id = crypto.randomUUID();
  return prisma.valuationActivation.create({ data: {
    id, requestId: id, fingerprint: id, actorId: actor.id, effectiveAt: new Date(), businessDate: new Date(),
    basis: "TEST", method: "TEST", balances: { create: {
      productId, openingQty: 0, openingValueMinor: BigInt(0), totalValueMinor: BigInt(0),
    } },
  } });
}
