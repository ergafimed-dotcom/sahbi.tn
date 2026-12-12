/**
 * Structured JSON logger with recursive secret redaction.
 * Never log raw tokens, API keys, signatures, or full message contents.
 *
 * A single optional sink lets the local sandbox capture already-redacted
 * entries for its trace inspector without changing any caller.
 */

import { AppError } from "@/lib/contracts/errors";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

export interface LogEntry {
  ts: string;
  level: LogLevel;
  event: string;
  fields: LogFields;
}

export type LogSink = (entry: LogEntry) => void;

const REDACTED = "[REDACTED]";
const TRUNCATED = "[TRUNCATED]";
const SECRET_KEY_PATTERN =
  /(token|secret|api[-_]?key|authorization|password|cookie|signature)/i;
const MAX_DEPTH = 5;
const MAX_ARRAY_ITEMS = 50;
const MAX_STRING_LENGTH = 2000;

let logSink: LogSink | null = null;

/** Installs (or clears) the process-wide log sink. Entries are pre-redacted. */
export function setLogSink(next: LogSink | null): void {
  logSink = next;
}

function redactValue(value: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) return TRUNCATED;
  if (typeof value === "string") {
    return value.length > MAX_STRING_LENGTH
      ? `${value.slice(0, MAX_STRING_LENGTH)}…`
      : value;
  }
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ARRAY_ITEMS).map((item) => redactValue(item, depth + 1));
    if (value.length > MAX_ARRAY_ITEMS) items.push(TRUNCATED);
    return items;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SECRET_KEY_PATTERN.test(key) ? REDACTED : redactValue(val, depth + 1);
    }
    return out;
  }
  return value;
}

/** Error shape safe to log: never includes secrets; includes stack for internal logs. */
export function serializeError(error: unknown): LogFields {
  if (error instanceof AppError) {
    return {
      name: error.name,
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      context: redactValue(error.context, 0),
    };
  }
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack };
  }
  return { message: String(error) };
}

function write(level: LogLevel, event: string, fields: LogFields = {}): void {
  const redactedFields = redactValue(fields, 0) as LogFields;
  const ts = new Date().toISOString();

  if (logSink) {
    try {
      logSink({ ts, level, event, fields: redactedFields });
    } catch {
      // A broken sink must never break logging.
    }
  }

  const line = JSON.stringify({ ts, level, event, ...redactedFields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (event: string, fields?: LogFields): void => write("debug", event, fields),
  info: (event: string, fields?: LogFields): void => write("info", event, fields),
  warn: (event: string, fields?: LogFields): void => write("warn", event, fields),
  error: (event: string, fields?: LogFields): void => write("error", event, fields),
};
