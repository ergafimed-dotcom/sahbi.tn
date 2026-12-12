import { afterEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/contracts/errors";
import { TRACE_SPANS } from "@/lib/contracts/trace";
import { logSpan, withTrace } from "@/lib/observability";

function capture(level: "log" | "warn" | "error"): ReturnType<typeof vi.spyOn> {
  return vi.spyOn(console, level).mockImplementation(() => {});
}

function lines(spy: ReturnType<typeof vi.spyOn>): Array<Record<string, unknown>> {
  return spy.mock.calls.map((call: unknown[]) => {
    const line = call[0];
    expect(typeof line).toBe("string");
    return JSON.parse(line as string) as Record<string, unknown>;
  });
}

function lastLine(spy: ReturnType<typeof vi.spyOn>): Record<string, unknown> {
  const parsed = lines(spy);
  expect(parsed).toHaveLength(1);
  const line = parsed[0];
  if (!line) throw new Error("expected one log line");
  return line;
}

const TRACE_ID = "6f9b5c1e-3a2d-4f7b-8c0e-1d2a3b4c5d6e";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("logSpan", () => {
  it("always includes trace_id and span, plus caller fields", () => {
    const log = capture("log");
    logSpan("info", TRACE_SPANS.agentProcess, TRACE_ID, "agent.step", { step: 2 });

    const parsed = lastLine(log);
    expect(parsed.level).toBe("info");
    expect(parsed.event).toBe("agent.step");
    expect(parsed.trace_id).toBe(TRACE_ID);
    expect(parsed.span).toBe("agent.process");
    expect(parsed.step).toBe(2);
  });

  it("never lets caller fields override trace_id or span", () => {
    const log = capture("log");
    logSpan("info", TRACE_SPANS.memoryRead, TRACE_ID, "memory.read_done", {
      trace_id: "spoofed",
      span: "spoofed",
      rows: 3,
    });

    const parsed = lastLine(log);
    expect(parsed.trace_id).toBe(TRACE_ID);
    expect(parsed.span).toBe("memory.read");
    expect(parsed.rows).toBe(3);
  });

  it("routes the requested level to the matching console method", () => {
    const warn = capture("warn");
    logSpan("warn", TRACE_SPANS.gatewayIntake, TRACE_ID, "gateway.slow");
    expect(lastLine(warn).level).toBe("warn");

    vi.restoreAllMocks();

    const error = capture("error");
    logSpan("error", TRACE_SPANS.schedulerRun, TRACE_ID, "scheduler.failed");
    expect(lastLine(error).level).toBe("error");
  });

  it("still writes trace fields when no extra fields are given", () => {
    const log = capture("log");
    logSpan("debug", TRACE_SPANS.gatewayOutbound, TRACE_ID, "gateway.sent");

    const parsed = lastLine(log);
    expect(parsed.trace_id).toBe(TRACE_ID);
    expect(parsed.span).toBe("gateway.outbound");
  });
});

describe("withTrace", () => {
  it("logs span start/end with duration_ms and returns the result", async () => {
    const log = capture("log");
    const now = vi.spyOn(Date, "now").mockReturnValueOnce(1_000).mockReturnValueOnce(1_042);

    const result = await withTrace(
      { trace_id: TRACE_ID, span: TRACE_SPANS.agentLlm },
      async () => "reply",
    );

    expect(result).toBe("reply");
    expect(now).toHaveBeenCalledTimes(2);

    const parsed = lines(log);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.event).toBe("trace.span_start");
    expect(parsed[0]?.trace_id).toBe(TRACE_ID);
    expect(parsed[0]?.span).toBe("agent.llm");
    expect(parsed[1]?.event).toBe("trace.span_end");
    expect(parsed[1]?.trace_id).toBe(TRACE_ID);
    expect(parsed[1]?.span).toBe("agent.llm");
    expect(parsed[1]?.duration_ms).toBe(42);
  });

  it("logs failures with duration_ms and the serialized error, then rethrows it", async () => {
    const error = capture("error");
    const boom = new AppError("LLM_TIMEOUT", "Gemini request timed out.", {
      retryable: true,
      context: { model: "gemini-2.5-pro" },
    });

    let caught: unknown;
    try {
      await withTrace({ trace_id: TRACE_ID, span: TRACE_SPANS.agentLlm }, async () => {
        throw boom;
      });
    } catch (thrown) {
      caught = thrown;
    }

    expect(caught).toBe(boom);

    const parsed = lastLine(error);
    expect(parsed.event).toBe("trace.span_error");
    expect(parsed.trace_id).toBe(TRACE_ID);
    expect(parsed.span).toBe("agent.llm");
    expect(typeof parsed.duration_ms).toBe("number");
    expect(parsed.duration_ms as number).toBeGreaterThanOrEqual(0);

    const serialized = parsed.error as Record<string, unknown>;
    expect(serialized.name).toBe("AppError");
    expect(serialized.code).toBe("LLM_TIMEOUT");
    expect(serialized.retryable).toBe(true);
  });

  it("serializes non-Error rejections and rethrows them unchanged", async () => {
    const error = capture("error");

    await expect(
      withTrace({ trace_id: TRACE_ID, span: TRACE_SPANS.memoryWrite }, async () => {
        throw "db down";
      }),
    ).rejects.toBe("db down");

    const parsed = lastLine(error);
    const serialized = parsed.error as Record<string, unknown>;
    expect(serialized.message).toBe("db down");
  });

  it("captures synchronous throws from the operation", async () => {
    capture("error");

    await expect(
      withTrace({ trace_id: TRACE_ID, span: TRACE_SPANS.schedulerRun }, () => {
        throw new Error("sync boom");
      }),
    ).rejects.toThrow("sync boom");
  });
});

