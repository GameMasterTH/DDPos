"use client";

import { useState, useTransition } from "react";
import { KeyRound, Users } from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import {
  inputStyle,
  labelStyle,
  panelStyle,
  primaryButton,
  rowAction,
  secondaryButton,
} from "@/components/ui/styles";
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
  const [resetTarget, setResetTarget] = useState<UserDTO | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [resetError, setResetError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleCreateUser = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setCreating(true);

    startTransition(async () => {
      try {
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
      } catch {
        setFeedback({ type: "error", text: "Could not create the account. Please try again." });
      } finally {
        setCreating(false);
      }
    });
  };

  const handleToggleActive = (user: UserDTO) => {
    setFeedback(null);
    startTransition(async () => {
      try {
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
      } catch {
        setFeedback({ type: "error", text: "Could not update account status. Please try again." });
      }
    });
  };

  const closeReset = () => {
    setResetTarget(null);
    setNewPassword("");
    setResetError(null);
  };

  const handleResetPassword = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!resetTarget || isPending) return;
    setFeedback(null);
    setResetError(null);
    startTransition(async () => {
      try {
        const result = await resetUserPasswordAction({ userId: resetTarget.id, newPassword });
        if (!result.ok) {
          setResetError(result.message);
          return;
        }

        closeReset();
        setFeedback({
          type: "success",
          text: `Password reset for "${result.data.username}". Active sessions have been revoked.`,
        });
      } catch {
        setResetError("Could not reset the password. Please try again.");
      }
    });
  };

  return (
    <section aria-labelledby="user-management-heading" className={panelStyle}>
      <header className="flex items-start gap-3 border-b border-border-warm px-4 py-4 sm:px-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-warm text-primary">
          <Users size={17} aria-hidden />
        </span>
        <div>
          <h2 id="user-management-heading" className="font-semibold">User Management</h2>
          <p className="mt-0.5 text-sm text-muted">
            Manage cashier and manager accounts. At least one manager must stay active.
          </p>
        </div>
      </header>

      <form
        onSubmit={handleCreateUser}
        className="grid gap-3 border-b border-border-warm p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.7fr)_auto] lg:items-end">
        <label className={labelStyle}>
          Username
          <input
            type="text"
            placeholder="Username (min 3 chars)"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="off"
            required
            minLength={3}
            disabled={isPending}
            className={`${inputStyle} min-h-11`}
          />
        </label>

        <label className={labelStyle}>
          Password
          <input
            type="password"
            placeholder="Password (min 8 chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            required
            minLength={8}
            disabled={isPending}
            className={`${inputStyle} min-h-11`}
          />
        </label>

        <label className={labelStyle}>
          Role
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as "CASHIER" | "MANAGER")}
            disabled={isPending}
            className={`${inputStyle} min-h-11`}>
            <option value="CASHIER">CASHIER</option>
            <option value="MANAGER">MANAGER</option>
          </select>
        </label>

        <button
          type="submit"
          disabled={isPending}
          className={`${primaryButton} min-h-11 self-end`}>
          {creating ? "Saving..." : "+ Create User"}
        </button>
      </form>

      {feedback && (
        <p
          role={feedback.type === "error" ? "alert" : "status"}
          className={`mx-4 mt-4 rounded-lg px-3 py-2.5 text-sm sm:mx-5 ${
            feedback.type === "error" ? "bg-danger-bg text-danger" : "bg-success-bg text-success"
          }`}>
          {feedback.text}
        </p>
      )}

      {users.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted">No accounts found.</p>
      ) : (
        <div
          role="region"
          aria-label="Staff accounts"
          tabIndex={0}
          className="scrollbar-subtle overflow-x-auto rounded-b-2xl">
          <table className="w-full min-w-[31rem] text-left text-sm">
            <thead className="border-b border-border-warm bg-canvas text-muted">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium sm:px-5">Username</th>
                <th scope="col" className="px-4 py-3 font-medium sm:px-5">Role</th>
                <th scope="col" className="px-4 py-3 font-medium sm:px-5">Status</th>
                <th scope="col" className="px-4 py-3 text-right font-medium sm:px-5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-warm">
              {users.map((user) => (
                <tr key={user.id} className="hover:bg-canvas/60 [&>td]:px-4 [&>td]:py-2.5 sm:[&>td]:px-5">
                  <td className="wrap-anywhere font-semibold">
                    {user.username}
                    {user.id === currentUserId && (
                      <span className="ml-1.5 text-xs font-medium text-muted">(you)</span>
                    )}
                  </td>
                  <td>
                    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
                      user.role === "MANAGER" ? "bg-surface-warm text-primary" : "bg-canvas text-muted"
                    }`}>
                      {user.role}
                    </span>
                  </td>
                  <td>
                    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
                      user.active ? "bg-success-bg text-success" : "bg-canvas text-muted"
                    }`}>
                      {user.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td>
                    <div className="flex flex-wrap justify-end gap-2 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleToggleActive(user)}
                        aria-label={`${user.active ? "Deactivate" : "Activate"} ${user.username}`}
                        className={`${rowAction} min-h-11 ${
                          user.active ? "text-danger hover:bg-danger-bg" : "text-success hover:bg-success-bg"
                        }`}>
                        {user.active ? "Deactivate" : "Activate"}
                      </button>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => {
                          setFeedback(null);
                          setResetTarget(user);
                        }}
                        aria-label={`Reset password for ${user.username}`}
                        className={`${rowAction} min-h-11 text-ink hover:bg-canvas`}>
                        <KeyRound size={14} aria-hidden />
                        Reset Password
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {resetTarget && (
        <Dialog
          title="Reset Password"
          onClose={closeReset}
          busy={isPending}
          footer={
            <>
              <button type="button" onClick={closeReset} disabled={isPending} className={secondaryButton}>
                Cancel
              </button>
              <button type="submit" form="reset-user-password" disabled={isPending || newPassword.length < 8} className={primaryButton}>
                {isPending ? "Saving..." : "Save"}
              </button>
            </>
          }>
          <form id="reset-user-password" onSubmit={handleResetPassword} className="space-y-4">
            <p className="wrap-anywhere text-sm text-muted">
              Set a new password for <strong className="font-semibold text-ink">{resetTarget.username}</strong>. Saving signs this user out of active sessions.
            </p>
            <label className={labelStyle}>
              New password
              <input
                type="password"
                placeholder="New password (8+)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                data-initial-focus
                required
                minLength={8}
                disabled={isPending}
                className={`${inputStyle} min-h-11`}
              />
            </label>
            {resetError && <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2.5 text-sm text-danger">{resetError}</p>}
          </form>
        </Dialog>
      )}
    </section>
  );
}
