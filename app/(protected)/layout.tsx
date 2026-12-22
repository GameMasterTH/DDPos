import AppShell from "@/components/layout/AppShell";
import { requireAuth } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { getAvailableFeatures } from "@/lib/server/navigation";

export default async function ProtectedLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await requireAuth();
  const settings = await db.storeSettings.findUnique({
    where: { id: "default" },
    select: { storeName: true, branchName: true },
  });
  const storeName = settings?.storeName?.trim() || "Marvelle POS";

  return (
    <AppShell
      user={session.user}
      storeName={storeName}
      branchName={settings?.branchName ?? ""}
      features={getAvailableFeatures(session.user)}>
      {children}
    </AppShell>
  );
}
