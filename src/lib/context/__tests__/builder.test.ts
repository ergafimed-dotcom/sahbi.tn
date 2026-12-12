import { describe, expect, it, vi } from "vitest";

import type { ActionLog } from "@/lib/actions/ledger";
import {
  buildTurnContext,
  CONTEXT_ACTION_LIMIT,
  CONTEXT_MESSAGE_LIMIT,
  formatDurableBlock,
  type ContextStore,
} from "@/lib/context/builder";

function action(overrides: Partial<ActionLog> = {}): ActionLog {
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
    created_at: "2026-12-12T10:00:00.000Z",
    completed_at: "2026-12-12T10:00:01.000Z",
    ...overrides,
  };
}

function store(overrides: Partial<ContextStore> = {}): ContextStore {
  return {
    recentMessages: vi.fn(async () => [
      { role: "user" as const, content: "قداش عندي؟", wa_message_id: "w1" },
      { role: "assistant" as const, content: "عندك 40 crédit", wa_message_id: "w2" },
    ]),
    preferences: vi.fn(async () => [
      { key: "profile:name", value: "أمين" },
      { key: "memo:1", value: "يحب القهوة" },
    ]),
    openTasks: vi.fn(async () => [
      { title: "خلّص الفاتورة", due_at: "2026-12-13T09:00:00.000Z" },
    ]),
    recentActions: vi.fn(async () => [action()]),
    pendingApprovals: vi.fn(async () => [
      { action_type: "send_message", preview_summary: "Email to test@example.com" },
    ]),
    ...overrides,
  };
}

describe("buildTurnContext", () => {
  it("maps stored roles to Gemini turns and keeps chronological order", async () => {
    const context = await buildTurnContext({ store: store(), userId: "u1" });
    expect(context.history).toEqual([
      { role: "user", text: "قداش عندي؟" },
      { role: "model", text: "عندك 40 crédit" },
    ]);
  });

  it("drops the inbound message that is already the current turn", async () => {
    const context = await buildTurnContext({
      store: store(),
      userId: "u1",
      excludeWaMessageId: "w1",
    });
    expect(context.history).toEqual([{ role: "model", text: "عندك 40 crédit" }]);
  });

  it("caps the message and action windows", async () => {
    const recentMessages = vi.fn(async () => []);
    const recentActions = vi.fn(async () => []);
    await buildTurnContext({
      store: store({ recentMessages, recentActions }),
      userId: "u1",
      messageLimit: 500,
      actionLimit: 99,
    });
    expect(recentMessages).toHaveBeenCalledWith("u1", 30);
    expect(recentActions).toHaveBeenCalledWith("u1", CONTEXT_ACTION_LIMIT);
    expect(CONTEXT_MESSAGE_LIMIT).toBe(12);
  });

  it("survives a failing sub-query instead of blocking the reply", async () => {
    const context = await buildTurnContext({
      store: store({
        preferences: vi.fn(async () => {
          throw new Error("db down");
        }),
        recentActions: vi.fn(async () => {
          throw new Error("db down");
        }),
      }),
      userId: "u1",
    });
    expect(context.history).toHaveLength(2);
    expect(context.durable).not.toContain("اسم المستخدم");
    // A failure is reported, not confused with "no data".
    expect(context.degraded).toContain("التفضيلات");
    expect(context.degraded).toContain("سجل الأفعال");
  });

  it("reports nothing degraded when every sub-query succeeds", async () => {
    const context = await buildTurnContext({ store: store(), userId: "u1" });
    expect(context.degraded).toEqual([]);
  });
});

describe("formatDurableBlock", () => {
  it("includes name, memos, tasks, real actions and pending approvals", () => {
    const block = formatDurableBlock({
      name: "أمين",
      preferences: [{ key: "memo:1", value: "يحب القهوة" }],
      tasks: [{ title: "خلّص الفاتورة", due_at: "2026-12-13T09:00:00.000Z" }],
      actions: [action()],
      approvals: [{ action_type: "send_message", preview_summary: "Email to test@example.com" }],
    });
    expect(block).toContain("أمين");
    expect(block).toContain("اسم المستخدم المعتمد");
    expect(block).toContain("يحب القهوة");
    expect(block).toContain("خلّص الفاتورة");
    expect(block).toContain("أرسلت بريداً");
    expect(block).toContain("بانتظار تأكيد صريح");
  });

  it("returns an empty string when there is nothing to inject", () => {
    expect(
      formatDurableBlock({ preferences: [], tasks: [], actions: [], approvals: [] }),
    ).toBe("");
  });

  it("shows preferences saved with a custom key, not only memo:", () => {
    const block = formatDurableBlock({
      preferences: [
        { key: "langue", value: "français" },
        { key: "profile:friendship_told", value: "2026-12-12T10:00:00.000Z" },
      ],
      tasks: [],
      actions: [],
      approvals: [],
    });
    expect(block).toContain("langue = français");
    expect(block).not.toContain("friendship_told");
  });

  it("never injects more than five action lines", () => {
    const actions = Array.from({ length: 9 }, (_, i) =>
      action({ id: `a${i}`, summary: `فعل ${i}` }),
    );
    const lines = formatDurableBlock({
      preferences: [],
      tasks: [],
      actions,
      approvals: [],
    })
      .split("\n")
      .filter((line) => line.includes("فعل"));
    expect(lines).toHaveLength(5);
  });
});
