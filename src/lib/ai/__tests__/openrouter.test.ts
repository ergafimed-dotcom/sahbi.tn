import { describe, expect, it, vi } from "vitest";

import { openRouterChat } from "@/lib/ai/openrouter";
import { shouldFallback } from "@/lib/ai/router";
import { AppError } from "@/lib/contracts/errors";

function ok(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200 });
}

const base = {
  apiKey: "or-key",
  baseUrl: "https://openrouter.test/api/v1/",
  model: "free-model:free",
  systemPrompt: "system",
  history: [{ role: "user" as const, text: "hi" }],
  userMessage: "u",
  timeoutMs: 1_000,
};

describe("openRouterChat", () => {
  it("posts an OpenAI-compatible body with the public attribution headers", async () => {
    const fetchImpl = vi.fn(async () =>
      ok({
        choices: [{ message: { content: " salut " } }],
        usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
      }),
    );

    const result = await openRouterChat({
      ...base,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result.text).toBe("salut");
    expect(result.usage).toEqual({ promptTokens: 4, outputTokens: 2, totalTokens: 6 });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://openrouter.test/api/v1/chat/completions");
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer or-key");
    expect(headers["HTTP-Referer"]).toBe("https://sahbi.tn");
    expect(headers["X-Title"]).toBe("Sahbi");
    expect(JSON.parse(String(init.body))).toMatchObject({ model: "free-model:free" });
  });

  it("marks an exhausted free route as retryable so the paid model runs next", async () => {
    for (const status of [402, 404, 429, 500]) {
      const fetchImpl = vi.fn(async () => new Response("nope", { status }));
      await expect(
        openRouterChat({ ...base, fetchImpl: fetchImpl as unknown as typeof fetch }),
      ).rejects.toMatchObject({ retryable: true });
    }
  });

  it("does not retry a malformed request", async () => {
    const fetchImpl = vi.fn(async () => new Response("bad", { status: 400 }));
    const error = await openRouterChat({
      ...base,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).retryable).toBe(false);
  });

  it("falls back when a reasoning-only model returns no content", async () => {
    const fetchImpl = vi.fn(async () =>
      ok({
        choices: [{ message: { content: "", reasoning: "thinking..." }, finish_reason: "length" }],
      }),
    );
    const error = await openRouterChat({
      ...base,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).retryable).toBe(true);
    expect(shouldFallback(error)).toBe(true);
  });

  it("sends the reasoning effort only for the models that need it", async () => {
    const fetchImpl = vi.fn(async () => ok({ choices: [{ message: { content: "ok" } }] }));
    await openRouterChat({
      ...base,
      reasoningEffort: "low",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({ reasoning: { effort: "low" } });

    const plain = vi.fn(async () => ok({ choices: [{ message: { content: "ok" } }] }));
    await openRouterChat({ ...base, fetchImpl: plain as unknown as typeof fetch });
    const [, plainInit] = plain.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(plainInit.body)).reasoning).toBeUndefined();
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
      openRouterChat({
        ...base,
        timeoutMs: 20,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: "LLM_TIMEOUT", retryable: true });
  });
});
