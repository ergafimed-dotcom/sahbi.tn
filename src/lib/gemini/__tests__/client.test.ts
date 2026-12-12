import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GEMINI_MODELS } from "@/lib/contracts/gemini";
import { resetServerEnvCacheForTests } from "@/lib/env/server";

import { generateReply } from "../client";

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:1");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-key");
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  resetServerEnvCacheForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetServerEnvCacheForTests();
});

function geminiOk(text = "ok") {
  return new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }),
    { status: 200 },
  );
}

describe("generateReply", () => {
  it("keeps a modest default cap", async () => {
    const fetchMock = vi.fn(async () => geminiOk());
    vi.stubGlobal("fetch", fetchMock);
    await generateReply({
      model: GEMINI_MODELS.free,
      systemPrompt: "s",
      history: [],
      userMessage: "u",
      timeoutMs: 1_000,
    });
    const call = fetchMock.mock.calls[0] as unknown[];
    const body = JSON.parse(String((call[1] as RequestInit).body)) as {
      generationConfig: { maxOutputTokens: number };
    };
    expect(body.generationConfig.maxOutputTokens).toBe(4096);
  });

  it("refuses a truncated answer instead of returning it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              candidates: [
                { finishReason: "MAX_TOKENS", content: { parts: [{ text: "cut" }] } },
              ],
            }),
            { status: 200 },
          ),
      ),
    );
    await expect(
      generateReply({
        model: GEMINI_MODELS.free,
        systemPrompt: "s",
        history: [],
        userMessage: "u",
        timeoutMs: 1_000,
      }),
    ).rejects.toThrow(/MAX_TOKENS/);
  });

  it("raises the cap for a whole page of code", async () => {
    const fetchMock = vi.fn(async () => geminiOk());
    vi.stubGlobal("fetch", fetchMock);
    await generateReply({
      model: GEMINI_MODELS.free,
      systemPrompt: "s",
      history: [],
      userMessage: "u",
      timeoutMs: 1_000,
      maxOutputTokens: 8192,
    });
    const call = fetchMock.mock.calls[0] as unknown[];
    const body = JSON.parse(String((call[1] as RequestInit).body)) as {
      generationConfig: { maxOutputTokens: number };
    };
    expect(body.generationConfig.maxOutputTokens).toBe(8192);
  });
});
