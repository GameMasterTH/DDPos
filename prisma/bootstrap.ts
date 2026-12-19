import "dotenv/config";
import { createCliDb } from "./cli-db";
import { hashPassword } from "../lib/server/password";

/**
 * Production-safe bootstrap script.
 * Creates singleton StoreSettings (THB / Asia/Bangkok) and an initial MANAGER account
 * from environment variables without inserting any mock products or demo sales.
 */
async function main() {
  const username = (process.env.BOOTSTRAP_MANAGER_USERNAME || "").trim();
  const password = process.env.BOOTSTRAP_MANAGER_PASSWORD || "";
  const storeName = (process.env.BOOTSTRAP_STORE_NAME || "Marvelle Cake").trim();
  const address = (process.env.BOOTSTRAP_STORE_ADDRESS || "").trim();
  const contact = (process.env.BOOTSTRAP_STORE_CONTACT || "").trim();
  const receiptFooter = (
    process.env.BOOTSTRAP_STORE_RECEIPT_FOOTER ||
    "Thank you for shopping at Marvelle Cake"
  ).trim();

  if (!username || username.length < 3) {
    throw new Error("BOOTSTRAP_MANAGER_USERNAME must be at least 3 characters.");
  }
  if (password.length < 12) {
    throw new Error(
      "BOOTSTRAP_MANAGER_PASSWORD must be at least 12 characters for production bootstrap.",
    );
  }
  if (!storeName) {
    throw new Error("BOOTSTRAP_STORE_NAME must not be empty.");
  }

  const handle = createCliDb(process.env.DATABASE_URL);

  try {
    await handle.prisma.$transaction(async (tx) => {
      await tx.storeSettings.upsert({
        where: { id: "default" },
        update: {},
        create: {
          id: "default",
          storeName,
          address,
          contact,
          currency: "THB",
          timezone: "Asia/Bangkok",
          receiptFooter,
        },
      });

      const existingManager = await tx.user.findUnique({
        where: { username },
      });

      if (!existingManager) {
        const passwordHash = await hashPassword(password);
        const manager = await tx.user.create({
          data: {
            username,
            passwordHash,
            role: "MANAGER",
            active: true,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: manager.id,
            action: "BOOTSTRAP_MANAGER_CREATED",
            entityType: "User",
            entityId: manager.id,
            metadata: { username: manager.username, role: manager.role },
          },
        });

        console.log(`Created initial manager account: ${manager.username}`);
      } else {
        console.log(`Manager account "${username}" already exists; skipped.`);
      }
    });

    console.log("Bootstrap complete (THB / Asia/Bangkok).");
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error("Bootstrap failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
