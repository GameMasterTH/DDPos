"use client";

import { useState, useTransition } from "react";
import {
  createUserAction,
  resetUserPasswordAction,
  toggleUserActiveAction,
} from "@/modules/users/actions";
import type { UserDTO } from "@/modules/users/service";

interface UserManagementPanelProps {
  initialUsers: UserDTO[];
  currentUserId: string;
}

export default function UserManagementPanel({
  initialUsers,
  currentUserId,
}: UserManagementPanelProps) {
  const [users, setUsers] = useState<UserDTO[]>(initialUsers);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"CASHIER" | "MANAGER">("CASHIER");
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleCreateUser = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    startTransition(async () => {
      const result = await createUserAction({ username, password, role });
      if (!result.ok) {
        setFeedback({ type: "error", text: result.message });
        return;
      }

      setUsers((prev) =>
        [...prev, result.data].sort((a, b) =>
          a.role === b.role
            ? a.username.localeCompare(b.username)
            : a.role.localeCompare(b.role),
        ),
      );
      setUsername("");
      setPassword("");
      setRole("CASHIER");
      setFeedback({
        type: "success",
        text: `Created ${result.data.role.toLowerCase()} account "${result.data.username}".`,
      });
    });
  };

  const handleToggleActive = (user: UserDTO) => {
    setFeedback(null);
    startTransition(async () => {
      const result = await toggleUserActiveAction({
        userId: user.id,
        active: !user.active,
      });

      if (!result.ok) {
        setFeedback({ type: "error", text: result.message });
        return;
      }

      setUsers((prev) =>
        prev.map((item) => (item.id === result.data.id ? result.data : item)),
      );
      setFeedback({
        type: "success",
        text: `${result.data.username} is now ${result.data.active ? "active" : "inactive"}.`,
      });
    });
  };

  const handleResetPassword = (userId: string) => {
    setFeedback(null);
    startTransition(async () => {
      const result = await resetUserPasswordAction({ userId, newPassword });
      if (!result.ok) {
        setFeedback({ type: "error", text: result.message });
        return;
      }

      setResetTargetId(null);
      setNewPassword("");
      setFeedback({
        type: "success",
        text: `Password reset for "${result.data.username}". Active sessions have been revoked.`,
      });
    });
  };

  return (
    <div className="bg-white rounded-xl shadow p-6 mt-6">
      <div className="mb-6">
        <h2 className="text-2xl font-semibold">User Management</h2>
        <p className="text-gray-500 text-sm mt-1">
          Create cashier or manager accounts, deactivate inactive staff, or reset
          passwords. The last active manager cannot be deactivated.
        </p>
      </div>

      {feedback && (
        <div
          role="status"
          className={`mb-5 rounded-lg px-4 py-3 text-sm border ${
            feedback.type === "success"
              ? "bg-green-50 border-green-200 text-green-800"
              : "bg-red-50 border-red-200 text-red-700"
          }`}>
          {feedback.text}
        </div>
      )}

      <form
        onSubmit={handleCreateUser}
        className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-6 pb-6 border-b">
        <input
          type="text"
          placeholder="Username (min 3 chars)"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
          minLength={3}
          disabled={isPending}
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
        />
        <input
          type="password"
          placeholder="Password (min 8 chars)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={8}
          disabled={isPending}
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm"
        />
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as "CASHIER" | "MANAGER")}
          disabled={isPending}
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white">
          <option value="CASHIER">CASHIER</option>
          <option value="MANAGER">MANAGER</option>
        </select>
        <button
          type="submit"
          disabled={isPending}
          className="bg-[#793E25] hover:bg-[#65321E] disabled:bg-[#793E25]/50 text-white rounded-lg px-4 py-2 text-sm font-medium transition cursor-pointer">
          {isPending ? "Saving..." : "+ Create User"}
        </button>
      </form>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-gray-600">
              <th className="py-3 pr-4">Username</th>
              <th className="py-3 pr-4">Role</th>
              <th className="py-3 pr-4">Status</th>
              <th className="py-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id} className="border-b last:border-b-0">
                <td className="py-3 pr-4 font-medium">
                  {user.username}
                  {user.id === currentUserId && (
                    <span className="ml-2 text-xs text-[#793E25]">(you)</span>
                  )}
                </td>
                <td className="py-3 pr-4">
                  <span
                    className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${
                      user.role === "MANAGER"
                        ? "bg-purple-100 text-purple-800"
                        : "bg-[#F0E0D4] text-[#793E25]"
                    }`}>
                    {user.role}
                  </span>
                </td>
                <td className="py-3 pr-4">
                  <span
                    className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${
                      user.active
                        ? "bg-green-100 text-green-800"
                        : "bg-gray-200 text-gray-600"
                    }`}>
                    {user.active ? "Active" : "Inactive"}
                  </span>
                </td>
                <td className="py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleToggleActive(user)}
                      className="text-[#793E25] hover:underline cursor-pointer disabled:opacity-50">
                      {user.active ? "Deactivate" : "Activate"}
                    </button>

                    {resetTargetId === user.id ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="password"
                          placeholder="New password (8+)"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          minLength={8}
                          disabled={isPending}
                          className="border border-gray-300 rounded px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={isPending || newPassword.length < 8}
                          onClick={() => handleResetPassword(user.id)}
                          className="bg-green-600 text-white px-2.5 py-1 rounded text-xs cursor-pointer disabled:opacity-50">
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetTargetId(null);
                            setNewPassword("");
                          }}
                          className="text-gray-500 text-xs cursor-pointer">
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => {
                          setResetTargetId(user.id);
                          setNewPassword("");
                        }}
                        className="text-gray-700 hover:underline cursor-pointer disabled:opacity-50">
                        Reset Password
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
