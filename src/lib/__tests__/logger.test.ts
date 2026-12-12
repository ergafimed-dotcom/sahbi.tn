import { afterEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/contracts/errors";
import { logger, serializeError } from "@/lib/logger";

function capture(level: "log" | "warn" | "error"): ReturnType<typeof vi.spyOn> {
  return vi.spyOn(console, level).mockImplementation(() => {});
}

function lastLine(spy: ReturnType<typeof vi.spyOn>): Record<string, unknown> {
  expect(spy).toHaveBeenCalledTimes(1);
  const line = spy.mock.calls[0]?.[0];
  expect(typeof line).toBe("string");
  return JSON.parse(line as string) as Record<string, unknown>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("logger", () => {
  it("writes one JSON line with timestamp, level and event", () => {
    const log = capture("log");
    logger.info("webhook.received", { messageId: "wamid.1" });

    const parsed = lastLine(log);
    expect(parsed.level).toBe("info");
    expect(parsed.event).toBe("webhook.received");
    expect(parsed.messageId).toBe("wamid.1");
    expect(typeof parsed.ts).toBe("string");
    expect(new Date(parsed.ts as string).toISOString()).toBe(parsed.ts);
  });

  it("routes warn and error to the matching console method", () => {
    const warn = capture("warn");
    logger.warn("rate.limited", { plan: "free" });
    expect(lastLine(warn).level).toBe("warn");

    vi.restoreAllMocks();

    const error = capture("error");
    logger.error("db.failed", { code: "DB_ERROR" });
    expect(lastLine(error).level).toBe("error");
  });

  it("redacts secret-looking keys recursively", () => {
    const log = capture("log");
    logger.info("agent.reply", {
      token: "tok-123",
      apiKey: "key-123",
      nested: { secret: "s-123", authorization: "Bearer abc", safe: "visible" },
      list: [{ password: "p-123" }, { cookie: "c-123" }],
      signature: "sig-123",
      phone: "+21650123456",
    });

    const parsed = lastLine(log);
    expect(parsed.token).toBe("[REDACTED]");
    expect(parsed.apiKey).toBe("[REDACTED]");
    expect(parsed.signature).toBe("[REDACTED]");

    const nested = parsed.nested as Record<string, unknown>;
    expect(nested.secret).toBe("[REDACTED]");
    expect(nested.authorization).toBe("[REDACTED]");
    expect(nested.safe).toBe("visible");

    const list = parsed.list as Array<Record<string, unknown>>;
    expect(list[0]?.password).toBe("[REDACTED]");
    expect(list[1]?.cookie).toBe("[REDACTED]");
    expect(parsed.phone).toBe("+21650123456");

    // No raw secret survives anywhere in the serialized line.
    expect(JSON.stringify(parsed)).not.toContain("tok-123");
    expect(JSON.stringify(parsed)).not.toContain("s-123");
    expect(JSON.stringify(parsed)).not.toContain("Bearer abc");
  });

  it("truncates very long strings and deep structures", () => {
    const log = capture("log");
    logger.info("big.payload", {
      text: "x".repeat(2500),
      deep: { a: { b: { c: { d: { e: { f: { g: "too deep" } } } } } } },
      many: Array.from({ length: 60 }, (_, index) => index),
    });

    const parsed = lastLine(log);
    const text = parsed.text as string;
    expect(text.length).toBe(2001);
    expect(text.endsWith("…")).toBe(true);

    const deep = parsed.deep as Record<string, unknown>;
    expect(JSON.stringify(deep)).toContain("[TRUNCATED]");

    const many = parsed.many as unknown[];
    expect(many).toHaveLength(51);
    expect(many[50]).toBe("[TRUNCATED]");
  });
});

describe("serializeError", () => {
  it("keeps AppError code but redacts its context", () => {
    const error = new AppError("DB_ERROR", "insert failed", {
      retryable: true,
      context: { table: "users", token: "supersecret-token", nested: { apiKey: "k-1" } },
    });

    const serialized = serializeError(error);
    expect(serialized.name).toBe("AppError");
    expect(serialized.code).toBe("DB_ERROR");
    expect(serialized.message).toBe("insert failed");
    expect(serialized.retryable).toBe(true);

    const context = serialized.context as Record<string, unknown>;
    expect(context.table).toBe("users");
    expect(context.token).toBe("[REDACTED]");
    expect((context.nested as Record<string, unknown>).apiKey).toBe("[REDACTED]");
    expect(JSON.stringify(serialized)).not.toContain("supersecret-token");
    expect(JSON.stringify(serialized)).not.toContain("k-1");
  });

  it("serializes plain errors with their name and stack", () => {
    const serialized = serializeError(new TypeError("boom"));
    expect(serialized.name).toBe("TypeError");
    expect(serialized.message).toBe("boom");
    expect(typeof serialized.stack).toBe("string");
  });

  it("serializes non-error values", () => {
    expect(serializeError("nope")).toEqual({ message: "nope" });
    expect(serializeError(42)).toEqual({ message: "42" });
  });
});
