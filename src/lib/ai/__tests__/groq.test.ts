import { describe, expect, it, vi } from "vitest";

import { groqChat } from "@/lib/ai/groq";
import { AppError } from "@/lib/contracts/errors";

function ok(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200 });
}

const base = {
  apiKey: "groq-key",
  baseUrl: "https://groq.test/v1/",
  model: "fast-model",
  systemPrompt: "system",
  history: [
    { role: "user" as const, text: "hi" },
    { role: "model" as const, text: "hello" },
  ],
  userMessage: "u",
  timeoutMs: 1_000,
};

describe("groqChat", () => {
  it("posts an OpenAI-compatible body and returns text + usage", async () => {
    const fetchImpl = vi.fn(async () =>
      ok({
        choices: [{ message: { content: " salut " } }],
        usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
      }),
    );

    const result = await groqChat({ ...base, fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(result.text).toBe("salut");
    expect(result.usage).toEqual({ promptTokens: 3, outputTokens: 2, totalTokens: 5 });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://groq.test/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer groq-key");
    const body = JSON.parse(String(init.body)) as { model: string; messages: unknown[] };
    expect(body.model).toBe("fast-model");
    expect(body.messages).toEqual([
      { role: "system", content: "system" },
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
      { role: "user", content: "u" },
    ]);
  });

  it("marks a 429 as retryable so the router can fall back", async () => {
    const fetchImpl = vi.fn(async () => new Response("quota", { status: 429 }));

    await expect(
      groqChat({ ...base, fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toMatchObject({ retryable: true });

    const fetchImpl500 = vi.fn(async () => new Response("down", { status: 500 }));
    await expect(
      groqChat({ ...base, fetchImpl: fetchImpl500 as unknown as typeof fetch }),
    ).rejects.toMatchObject({ retryable: true });
  });

  it("does not retry a 400", async () => {
    const fetchImpl = vi.fn(async () => new Response("bad", { status: 400 }));
    const error = await groqChat({
      ...base,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).retryable).toBe(false);
  });

  it("turns an abort into a retryable timeout", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );

    await expect(
      groqChat({
        ...base,
        timeoutMs: 20,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: "LLM_TIMEOUT", retryable: true });
  });
});
