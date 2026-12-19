import UserManagementPanel from "@/components/settings/UserManagementPanel";
import { requireRole } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { listUsers } from "@/modules/users/service";

export default async function SettingsPage() {
  const session = await requireRole("MANAGER");
  const users = await listUsers(db, session.user);

  return (
    <div className="p-8">
      <h1 className="text-5xl font-bold mb-8">Settings</h1>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl shadow p-6">
          <h2 className="text-xl font-semibold mb-2">Store Information</h2>

          <p className="text-gray-500">
            Manage store name, logo, address and contact information.
          </p>
        </div>

        <div className="bg-white rounded-xl shadow p-6">
          <h2 className="text-xl font-semibold mb-2">Receipt Settings</h2>

          <p className="text-gray-500">Configure receipt printing options.</p>
        </div>

        <div className="bg-white rounded-xl shadow p-6">
          <h2 className="text-xl font-semibold mb-2">Tax Settings</h2>

          <p className="text-gray-500">Configure tax and service fees.</p>
        </div>

        <div className="bg-white rounded-xl shadow p-6">
          <h2 className="text-xl font-semibold mb-2">User Management</h2>

          <p className="text-gray-500">
            Manage cashier and manager accounts below.
          </p>
        </div>
      </div>

      <UserManagementPanel
        initialUsers={users}
        currentUserId={session.user.id}
      />
    </div>
  );
}
