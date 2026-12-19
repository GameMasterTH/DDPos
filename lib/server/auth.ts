import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { UserRole } from "@/generated/prisma/client";
import { db } from "./db";
import { AppError } from "./errors";
import {
  defaultLandingPathForRole,
  hasPermission,
  type Permission,
} from "./authorization";
import {
  SESSION_COOKIE_NAME,
  validateDbSession,
  type AuthSession,
} from "./session";

export const getSession = cache(async (): Promise<AuthSession | null> => {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return validateDbSession(db, token);
});

export async function setSessionCookie(
  token: string,
  expiresAt: Date,
): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
}

/**
 * Use in Server Components (pages/layouts). Redirects to /login if unauthenticated.
 */
export async function requireAuth(): Promise<AuthSession> {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }
  return session;
}

/**
 * Use in Server Components for role-restricted routes. Redirects unauthorized roles to their landing route.
 */
export async function requireRole(role: UserRole): Promise<AuthSession> {
  const session = await requireAuth();
  if (session.user.role !== role) {
    redirect(defaultLandingPathForRole(session.user.role));
  }
  return session;
}

/**
 * Use in Server Actions. Throws AppError("UNAUTHENTICATED") instead of redirecting.
 */
export async function requireActionAuth(): Promise<AuthSession> {
  const session = await getSession();
  if (!session) {
    throw new AppError("UNAUTHENTICATED", "Please sign in to continue.");
  }
  return session;
}

/**
 * Use in Server Actions. Throws AppError("FORBIDDEN") if actor lacks the required permission.
 */
export async function requireActionPermission(
  permission: Permission,
): Promise<AuthSession> {
  const session = await requireActionAuth();
  if (!hasPermission(session.user, permission)) {
    throw new AppError(
      "FORBIDDEN",
      "You do not have permission to perform this action.",
    );
  }
  return session;
}
