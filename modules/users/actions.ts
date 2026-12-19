"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  clearSessionCookie,
  requireActionPermission,
  setSessionCookie,
} from "@/lib/server/auth";
import { defaultLandingPathForRole } from "@/lib/server/authorization";
import { db } from "@/lib/server/db";
import { toActionError, type ActionResult } from "@/lib/server/errors";
import { loginRateLimiter } from "@/lib/server/rate-limit";
import {
  authenticateCredentials,
  createDbSession,
  revokeDbSession,
  SESSION_COOKIE_NAME,
} from "@/lib/server/session";
import { loginSchema } from "./schema";
import {
  createUser,
  resetUserPassword,
  setUserActive,
  type UserDTO,
} from "./service";

export type LoginActionState =
  | {
      error?: string;
    }
  | undefined;

export async function loginAction(
  _prevState: LoginActionState,
  formData: FormData,
): Promise<LoginActionState> {
  const parsed = loginSchema.safeParse({
    username: formData.get("username"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { error: "Please enter both username and password." };
  }

  const { username, password } = parsed.data;
  const headerStore = await headers();
  const forwardedFor = headerStore.get("x-forwarded-for")?.split(",")[0]?.trim();
  const clientKey = `${forwardedFor || "local"}:${username.toLowerCase()}`;

  const limit = loginRateLimiter.check(clientKey);
  if (!limit.allowed) {
    return {
      error: `Too many failed login attempts. Please wait ${limit.retryAfterSeconds} seconds and try again.`,
    };
  }

  const user = await authenticateCredentials(db, username, password);
  if (!user) {
    loginRateLimiter.recordFailure(clientKey);
    return { error: "Invalid username or password." };
  }

  loginRateLimiter.reset(clientKey);
  const session = await createDbSession(db, user.id);
  await setSessionCookie(session.token, session.expiresAt);

  await db.auditLog.create({
    data: {
      actorId: user.id,
      action: "USER_LOGIN",
      entityType: "User",
      entityId: user.id,
      metadata: { username: user.username, role: user.role },
    },
  });

  redirect(defaultLandingPathForRole(user.role));
}

export async function logoutAction(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  await revokeDbSession(db, token);
  await clearSessionCookie();
  redirect("/login");
}

export async function createUserAction(input: {
  username: string;
  password: string;
  role: "MANAGER" | "CASHIER";
}): Promise<ActionResult<UserDTO>> {
  try {
    const session = await requireActionPermission("users:manage");
    const created = await createUser(db, session.user, input);
    revalidatePath("/settings");
    return { ok: true, data: created };
  } catch (err) {
    return toActionError(err);
  }
}

export async function toggleUserActiveAction(input: {
  userId: string;
  active: boolean;
}): Promise<ActionResult<UserDTO>> {
  try {
    const session = await requireActionPermission("users:manage");
    const updated = await setUserActive(db, session.user, input);
    revalidatePath("/settings");
    return { ok: true, data: updated };
  } catch (err) {
    return toActionError(err);
  }
}

export async function resetUserPasswordAction(input: {
  userId: string;
  newPassword: string;
}): Promise<ActionResult<{ id: string; username: string }>> {
  try {
    const session = await requireActionPermission("users:manage");
    const result = await resetUserPassword(db, session.user, input);
    revalidatePath("/settings");
    return { ok: true, data: result };
  } catch (err) {
    return toActionError(err);
  }
}
