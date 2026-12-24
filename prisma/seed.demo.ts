import "dotenv/config";
import { createCliDb } from "./cli-db";
import { hashPassword } from "../lib/server/password";
import { activationId, lockCatalog } from "../modules/costing/valuation";

/**
 * Optional DEVELOPMENT-ONLY demo seed.
 * Never run in production. Inserts demo bakery products (THB satang) and opening stock movements.
 */
async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run demo seed in production environment.");
  }

  const handle = createCliDb(process.env.DATABASE_URL);

  try {
    await handle.prisma.$transaction(async (tx) => {
      await lockCatalog(tx);
      if (await tx.valuationActivation.findUnique({ where: { id: activationId } })) {
        throw new Error("Demo seed is disabled after valuation activation.");
      }
      await tx.storeSettings.upsert({
        where: { id: "default" },
        update: {},
        create: {
          id: "default",
          storeName: "Marvelle Cake",
          address: "Bangkok, Thailand",
          contact: "02-000-0000",
          currency: "THB",
          timezone: "Asia/Bangkok",
          receiptFooter: "Thank you for shopping at Marvelle Cake",
        },
      });

      const managerPasswordHash = await hashPassword("DemoManager123!");
      const manager = await tx.user.upsert({
        where: { username: "demo_manager" },
        update: {},
        create: {
          username: "demo_manager",
          passwordHash: managerPasswordHash,
          role: "MANAGER",
          active: true,
        },
      });

      const cashierPasswordHash = await hashPassword("DemoCashier123!");
      await tx.user.upsert({
        where: { username: "demo_cashier" },
        update: {},
        create: {
          username: "demo_cashier",
          passwordHash: cashierPasswordHash,
          role: "CASHIER",
          active: true,
        },
      });

      // Prices in THB satang (baht * 100)
      const demoProducts = [
        {
          sku: "MC-001",
          name: "Chiffon Cake Pandan",
          category: "Cake",
          priceMinor: 16500, // 165.00 THB
          openingStock: 15,
        },
        {
          sku: "MC-002",
          name: "Butter Cake Vanilla",
          category: "Cake",
          priceMinor: 18500, // 185.00 THB
          openingStock: 10,
        },
        {
          sku: "MC-003",
          name: "Brownies Panggang",
          category: "Brownies",
          priceMinor: 19500, // 195.00 THB
          openingStock: 8,
        },
        {
          sku: "MC-004",
          name: "Marble Cake",
          category: "Cake",
          priceMinor: 17500, // 175.00 THB
          openingStock: 12,
        },
      ];

      for (const item of demoProducts) {
        const existing = await tx.product.findUnique({
          where: { sku: item.sku },
        });

        if (!existing) {
          const created = await tx.product.create({
            data: {
              sku: item.sku,
              name: item.name,
              categoryMaster: {
                connectOrCreate: { where: { name: item.category }, create: { name: item.category } },
              },
              priceMinor: item.priceMinor,
              stockQty: item.openingStock,
              active: true,
            },
          });

          await tx.inventoryMovement.create({
            data: {
              productId: created.id,
              delta: item.openingStock,
              reason: "DEMO_OPENING_STOCK",
              actorId: manager.id,
            },
          });
        }
      }
    });

    console.log("Demo seed complete (development only).");
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error("Demo seed failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
