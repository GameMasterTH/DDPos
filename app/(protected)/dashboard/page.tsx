import DashboardClient from "@/components/dashboard/DashboardClient";
import { requireRole } from "@/lib/server/auth";
import { ordersEnabled, productionEnabled } from "@/lib/server/bakery";
import { db } from "@/lib/server/db";
import { getDashboardSummary } from "@/modules/sales/queries";
import { getStoreSettings } from "@/modules/settings/service";

export default async function DashboardPage() {
  const session = await requireRole("MANAGER");
  const [summary, settings] = await Promise.all([
    getDashboardSummary(db, session.user, new Date(), {
      orders: ordersEnabled(),
      production: productionEnabled(),
    }),
    getStoreSettings(db, session.user),
  ]);

  return (
    <DashboardClient
      summary={summary}
      storeName={settings.storeName || "Marvelle POS"}
    />
  );
}
