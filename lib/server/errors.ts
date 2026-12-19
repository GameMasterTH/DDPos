export type AppErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "OUT_OF_STOCK"
  | "PRICE_CHANGED"
  | "INSUFFICIENT_CASH"
  | "CONFLICT"
  | "TEMPORARY_UNAVAILABLE"
  | "INTERNAL_ERROR";

export class AppError extends Error {
  public readonly code: AppErrorCode;
  public readonly fieldErrors?: Record<string, string[]>;

  constructor(
    code: AppErrorCode,
    message: string,
    fieldErrors?: Record<string, string[]>,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: AppErrorCode;
      message: string;
      fieldErrors?: Record<string, string[]>;
    };

export function toActionError(err: unknown): {
  ok: false;
  code: AppErrorCode;
  message: string;
  fieldErrors?: Record<string, string[]>;
} {
  if (err instanceof AppError) {
    return {
      ok: false,
      code: err.code,
      message: err.message,
      fieldErrors: err.fieldErrors,
    };
  }

  return {
    ok: false,
    code: "INTERNAL_ERROR",
    message: "An unexpected error occurred. Please try again.",
  };
}
