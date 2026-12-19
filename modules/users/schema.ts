import { z } from "zod";

export const loginSchema = z.object({
  username: z.string().trim().min(1, "Username is required").max(64),
  password: z.string().min(1, "Password is required").max(128),
});

export const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, "Username must be at least 3 characters")
    .max(32, "Username must be at most 32 characters")
    .regex(
      /^[a-zA-Z0-9_.-]+$/,
      "Username may only contain letters, numbers, '.', '_' and '-'",
    ),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
  role: z.enum(["MANAGER", "CASHIER"]),
});

export const setUserActiveSchema = z.object({
  userId: z.string().trim().min(1, "User ID is required"),
  active: z.boolean(),
});

export const resetUserPasswordSchema = z.object({
  userId: z.string().trim().min(1, "User ID is required"),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters")
    .max(128, "New password must be at most 128 characters"),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type SetUserActiveInput = z.infer<typeof setUserActiveSchema>;
export type ResetUserPasswordInput = z.infer<typeof resetUserPasswordSchema>;
