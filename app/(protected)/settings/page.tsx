import StoreSettingsPanel from "@/components/settings/StoreSettingsPanel";
import UserManagementPanel from "@/components/settings/UserManagementPanel";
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
    <div className="p-4 sm:p-6 lg:p-8">
      <h1 className="mb-6 text-3xl font-bold text-[#30241F] sm:text-4xl">
        ตั้งค่าร้าน (Settings)
      </h1>

      <StoreSettingsPanel initialSettings={settings} />

      <UserManagementPanel
        initialUsers={users}
        currentUserId={session.user.id}
      />
    </div>
  );
}
