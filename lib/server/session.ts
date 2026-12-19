import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient, UserRole } from "@/generated/prisma/client";
import { verifyPassword } from "./password";

export const SESSION_COOKIE_NAME = "ddpos_session";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

// Valid scrypt hash used for constant-time dummy verification when username is not found
const DUMMY_PASSWORD_HASH =
  "scrypt$16384$8$1$00112233445566778899aabbccddeeff$" + "00".repeat(64);

export interface AuthUser {
  id: string;
  username: string;
  role: UserRole;
}

export interface AuthSession {
  sessionId: string;
  expiresAt: Date;
  user: AuthUser;
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createDbSession(
  prisma: PrismaClient,
  userId: string,
  now = new Date(),
): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  const session = await prisma.session.create({
    data: {
      tokenHash,
      userId,
      expiresAt,
    },
    select: {
      id: true,
      expiresAt: true,
    },
  });

  return {
    token,
    sessionId: session.id,
    expiresAt: session.expiresAt,
  };
}

export async function validateDbSession(
  prisma: PrismaClient,
  token: string | undefined | null,
  now = new Date(),
): Promise<AuthSession | null> {
  if (!token || token.length < 16) {
    return null;
  }

  const tokenHash = hashSessionToken(token);
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      expiresAt: true,
      revokedAt: true,
      user: {
        select: {
          id: true,
          username: true,
          role: true,
          active: true,
        },
      },
    },
  });

  if (!session) {
    return null;
  }

  if (session.revokedAt !== null) {
    return null;
  }

  if (session.expiresAt <= now) {
    return null;
  }

  if (!session.user.active) {
    return null;
  }

  return {
    sessionId: session.id,
    expiresAt: session.expiresAt,
    user: {
      id: session.user.id,
      username: session.user.username,
      role: session.user.role,
    },
  };
}

export async function revokeDbSession(
  prisma: PrismaClient,
  token: string | undefined | null,
): Promise<void> {
  if (!token) {
    return;
  }

  const tokenHash = hashSessionToken(token);
  await prisma.session.updateMany({
    where: {
      tokenHash,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });
}

export async function revokeAllUserSessions(
  prisma: PrismaClient,
  userId: string,
): Promise<void> {
  await prisma.session.updateMany({
    where: {
      userId,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });
}

export async function authenticateCredentials(
  prisma: PrismaClient,
  username: string,
  password: string,
): Promise<AuthUser | null> {
  const normalizedUsername = username.trim();
  if (!normalizedUsername || !password) {
    return null;
  }

  const user = await prisma.user.findUnique({
    where: { username: normalizedUsername },
    select: {
      id: true,
      username: true,
      passwordHash: true,
      role: true,
      active: true,
    },
  });

  if (!user || !user.active) {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    return null;
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    return null;
  }

  return {
    id: user.id,
    username: user.username,
    role: user.role,
  };
}
