import { describe, expect, it, vi } from "vitest";

import type { ContentTurnInput, ContentTurnResult } from "@/lib/contracts/gemini";
import { runBrainTurn, BRAIN_MAX_TOOL_CALLS } from "@/brain";
import { brainToolDeclarations } from "@/brain/tools";
import type { BrainToolOutcome } from "@/brain/tools";

function turn(overrides: Partial<ContentTurnResult> = {}): ContentTurnResult {
  return {
    text: "",
    functionCalls: [],
    model: "gemini-3.5-flash-lite",
    latencyMs: 10,
    usage: { promptTokens: 10, outputTokens: 5, totalTokens: 15 },
    ...overrides,
  };
}

function baseInput(overrides: Partial<Parameters<typeof runBrainTurn>[0]> = {}) {
  return {
    model: "gemini-3.5-flash-lite" as const,
    systemPrompt: "system",
    history: [],
    userMessage: "قداش عندي فلوس؟",
    timeoutMs: 1000,
    executeTool: vi.fn(async (): Promise<BrainToolOutcome> => ({ text: "40", isError: false })),
    ...overrides,
  };
}

describe("runBrainTurn", () => {
  it("dispatches a requested tool and returns the model's final text", async () => {
    const generate = vi
      .fn<(input: ContentTurnInput) => Promise<ContentTurnResult>>()
      .mockResolvedValueOnce(
        turn({ functionCalls: [{ name: "sahbi_task_list", args: {} }] }),
      )
      .mockResolvedValueOnce(turn({ text: "عندك 40 crédit" }));

    const executeTool = vi.fn(async () => ({ text: "40", isError: false }));
    const result = await runBrainTurn(baseInput({ generate, executeTool }));

    expect(result.text).toBe("عندك 40 crédit");
    expect(result.toolCalls).toEqual([{ name: "sahbi_task_list", args: {} }]);
    expect(executeTool).toHaveBeenCalledTimes(1);

    // The second model call must carry the model's tool request AND the
    // real functionResponse, otherwise Gemini loses the tool result.
    const secondContents = generate.mock.calls[1]![0].contents;
    const flat = JSON.stringify(secondContents);
    expect(flat).toContain("functionCall");
    expect(flat).toContain("functionResponse");
    expect(flat).toContain("40");
  });

  it("reports tool errors to the model instead of throwing", async () => {
    const generate = vi
      .fn<(input: ContentTurnInput) => Promise<ContentTurnResult>>()
      .mockResolvedValueOnce(
        turn({ functionCalls: [{ name: "sahbi_web_search", args: { query: "x" } }] }),
      )
      .mockResolvedValueOnce(turn({ text: "ما لقيتش نتيجة" }));

    const result = await runBrainTurn(
      baseInput({
        generate,
        executeTool: async () => ({ text: "search down", isError: true }),
      }),
    );

    expect(result.text).toBe("ما لقيتش نتيجة");
    const flat = JSON.stringify(generate.mock.calls[1]![0].contents);
    expect(flat).toContain("error");
    expect(flat).toContain("search down");
  });

  it("collects pending approvals without pretending the action ran", async () => {
    const generate = vi
      .fn<(input: ContentTurnInput) => Promise<ContentTurnResult>>()
      .mockResolvedValueOnce(
        turn({
          functionCalls: [
            { name: "sahbi_app_execute", args: { toolSlug: "GMAIL_SEND_EMAIL" } },
          ],
        }),
      )
      .mockResolvedValueOnce(turn({ text: "أكدلي باش نبعث البريد" }));

    const result = await runBrainTurn(
      baseInput({
        generate,
        executeTool: async () => ({
          text: "en attente de confirmation",
          isError: false,
          pendingApproval: { approvalId: "ap-1", summary: "أرسل بريد" },
        }),
      }),
    );

    expect(result.approvals).toEqual([{ approvalId: "ap-1", summary: "أرسل بريد" }]);
    expect(result.text).toContain("أكدلي");
  });

  it("retries instead of relaying a leaked textual tool call", async () => {
    const generate = vi
      .fn<(input: ContentTurnInput) => Promise<ContentTurnResult>>()
      .mockResolvedValueOnce(
        turn({
          text: "declaration:default_api:sahbi_app_list_tools(toolkit:canva)",
        }),
      )
      .mockResolvedValueOnce(turn({ text: "باهي، توة نتحقق من Canva." }));

    const result = await runBrainTurn(baseInput({ generate }));

    expect(result.text).toBe("باهي، توة نتحقق من Canva.");
    expect(result.text).not.toContain("declaration");
    expect(generate).toHaveBeenCalledTimes(2);
    const retry = JSON.stringify(generate.mock.calls[1]![0].contents);
    expect(retry).toContain("appel d'outil en texte");
  });

  it("never returns a leaked trace when the retry budget is exhausted", async () => {
    const generate = vi
      .fn<(input: ContentTurnInput) => Promise<ContentTurnResult>>()
      .mockResolvedValue(
        turn({ text: "declaration:default_api:sahbi_app_list_tools(toolkit:canva)" }),
      );

    const result = await runBrainTurn(baseInput({ generate, maxRounds: 1 }));

    expect(result.text.length).toBeGreaterThan(0);
    expect(result.text).not.toContain("declaration");
    expect(result.text).not.toContain("sahbi_app_list_tools");
  });

  it("caps the total number of tool calls", async () => {
    const manyCalls = Array.from({ length: BRAIN_MAX_TOOL_CALLS + 3 }, (_, i) => ({
      name: "sahbi_task_list",
      args: { i },
    }));
    const generate = vi
      .fn<(input: ContentTurnInput) => Promise<ContentTurnResult>>()
      .mockResolvedValueOnce(turn({ functionCalls: manyCalls }))
      .mockResolvedValueOnce(turn({ text: "تم" }));

    const executeTool = vi.fn(async () => ({ text: "ok", isError: false }));
    const result = await runBrainTurn(baseInput({ generate, executeTool }));

    expect(executeTool).toHaveBeenCalledTimes(BRAIN_MAX_TOOL_CALLS);
    expect(result.toolCalls).toHaveLength(BRAIN_MAX_TOOL_CALLS);
  });

  it("forces a plain answer when the round budget is exhausted", async () => {
    const generate = vi
      .fn<(input: ContentTurnInput) => Promise<ContentTurnResult>>()
      .mockResolvedValue(turn({ functionCalls: [{ name: "sahbi_task_list", args: {} }] }));

    const result = await runBrainTurn(
      baseInput({ generate, maxRounds: 2, executeTool: async () => ({ text: "ok", isError: false }) }),
    );

    // 2 tool rounds + 1 final call without tools.
    expect(generate).toHaveBeenCalledTimes(3);
    expect(generate.mock.calls[2]![0].tools).toBeUndefined();
    expect(result.rounds).toBe(3);
  });

  it("never exposes the phone as a model-controlled tool argument", () => {
    const declarations = brainToolDeclarations();
    expect(declarations.length).toBeGreaterThan(0);
    for (const declaration of declarations) {
      const properties = declaration.parameters.properties as Record<string, unknown>;
      expect(properties.phone).toBeUndefined();
      expect((declaration.parameters.required as string[] | undefined) ?? []).not.toContain(
        "phone",
      );
    }
  });
});
