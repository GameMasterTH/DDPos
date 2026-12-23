import StoreSettingsPanel from "@/components/settings/StoreSettingsPanel";
import UserManagementPanel from "@/components/settings/UserManagementPanel";
import { pageStyle, titleStyle } from "@/components/ui/styles";
import { requireRole } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { getStoreSettings } from "@/modules/settings/service";
import { listUsers } from "@/modules/users/service";

export default async function SettingsPage() {
  const session = await requireRole("MANAGER");
  const [settings, users] = await Promise.all([
    getStoreSettings(db, session.user),
    listUsers(db, session.user),
  ]);

  return (
    <div className={pageStyle}>
      <header>
        <h1 className={titleStyle}>ตั้งค่าร้าน (Settings)</h1>
        <p className="mt-1 text-sm text-muted">Manage store details, receipts, and staff accounts.</p>
      </header>

      <StoreSettingsPanel initialSettings={settings} />

      <UserManagementPanel
        initialUsers={users}
        currentUserId={session.user.id}
      />
    </div>
  );
}
