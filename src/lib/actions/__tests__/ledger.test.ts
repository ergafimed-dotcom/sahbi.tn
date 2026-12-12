import { describe, expect, it } from "vitest";

import { formatActionLine, type ActionLog } from "@/lib/actions/ledger";

function row(overrides: Partial<ActionLog> = {}): ActionLog {
  return {
    id: "a1",
    user_id: "u1",
    kind: "email",
    status: "completed",
    summary: "أرسلت بريداً لـ test@example.com",
    tool: "GMAIL_SEND_EMAIL",
    payload: null,
    result: null,
    error: null,
    approval_id: null,
    trace_id: null,
    created_at: "2026-12-12T10:05:00.000Z",
    completed_at: null,
    ...overrides,
  };
}

describe("formatActionLine", () => {
  it("renders a completed action with its local minute timestamp", () => {
    expect(formatActionLine(row())).toBe(
      "✅ 2026-12-12 10:05 — أرسلت بريداً لـ test@example.com",
    );
  });

  it("distinguishes failed, pending and cancelled rows", () => {
    expect(formatActionLine(row({ status: "failed" })).startsWith("❌")).toBe(true);
    expect(formatActionLine(row({ status: "pending" })).startsWith("⏳")).toBe(true);
    expect(formatActionLine(row({ status: "cancelled" })).startsWith("🚫")).toBe(true);
  });
});
