/**
 * Canonical error contract. Every layer throws AppError (or wraps unknown
 * errors with toAppError) so callers can branch on a stable `code` instead of
 * parsing messages.
 */

export const ERROR_CODES = [
  "ENV_MISSING",
  "DB_ERROR",
  "RATE_LIMITED",
  "LLM_TIMEOUT",
  "LLM_ERROR",
  "VOICE_ERROR",
  "WHATSAPP_SEND_FAILED",
  "INVALID_SIGNATURE",
  "MALFORMED_PAYLOAD",
  "UNKNOWN",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type ErrorContext = Record<string, unknown>;

export interface AppErrorOptions {
  retryable?: boolean;
  context?: ErrorContext;
  cause?: unknown;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly context: ErrorContext;
  override readonly cause?: unknown;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.context = options.context ?? {};
    this.cause = options.cause;
  }

  /** Shape safe to expose to end users (no stack, no context). */
  toSafeJSON(): { code: ErrorCode; message: string; retryable: boolean } {
    return { code: this.code, message: this.message, retryable: this.retryable };
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

export function toAppError(error: unknown, fallbackCode: ErrorCode = "UNKNOWN"): AppError {
  if (isAppError(error)) return error;
  return new AppError(fallbackCode, errorMessage(error), { cause: error });
}
