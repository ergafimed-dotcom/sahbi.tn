import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GEMINI_MODELS } from "@/lib/contracts/gemini";
import { resetServerEnvCacheForTests } from "@/lib/env/server";

import { generateReply, transcribeAudio, TRANSCRIBE_TIMEOUT_MS } from "../client";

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

  it("uses the routed credential when one is provided", async () => {
    const fetchMock = vi.fn(async () => geminiOk());
    vi.stubGlobal("fetch", fetchMock);
    await generateReply({
      model: GEMINI_MODELS.free,
      systemPrompt: "s",
      history: [],
      userMessage: "u",
      timeoutMs: 1_000,
      credential: { apiKey: "pool-key", baseUrl: "https://gemini.test/v1beta" },
    });
    const call = fetchMock.mock.calls[0] as unknown[];
    expect(String(call[0])).toBe(
      "https://gemini.test/v1beta/models/gemini-3.5-flash-lite:generateContent",
    );
    expect(
      ((call[1] as RequestInit).headers as Record<string, string>)["x-goog-api-key"],
    ).toBe("pool-key");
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

describe("transcribeAudio", () => {
  it("uses a dedicated transcribe model with a WhatsApp-sized budget", () => {
    expect(GEMINI_MODELS.transcribe).toMatch(/transcribe/);
    expect(TRANSCRIBE_TIMEOUT_MS).toBeLessThanOrEqual(20_000);
  });

  it("sends the base MIME type and returns the transcript", async () => {
    const fetchMock = vi.fn(async () => geminiOk("سلام، كيفاش"));
    vi.stubGlobal("fetch", fetchMock);

    const text = await transcribeAudio({
      base64: "AA==",
      mimeType: "audio/ogg; codecs=opus",
      model: GEMINI_MODELS.free,
      timeoutMs: 1_000,
    });

    expect(text).toBe("سلام، كيفاش");
    const call = fetchMock.mock.calls[0] as unknown[];
    const body = JSON.parse(String((call[1] as RequestInit).body)) as {
      contents: Array<{ parts: Array<{ inlineData?: { mimeType: string } }> }>;
    };
    expect(body.contents[0]?.parts[0]?.inlineData?.mimeType).toBe("audio/ogg");
  });

  it("does not retry a timeout: the total budget is already spent", async () => {
    const fetchMock = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      transcribeAudio({
        base64: "AA==",
        mimeType: "audio/ogg",
        model: GEMINI_MODELS.free,
        timeoutMs: 50,
      }),
    ).rejects.toThrow(/timed out/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a fast transient failure inside the same budget", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("busy", { status: 503 }))
      .mockResolvedValueOnce(geminiOk("نص"));
    vi.stubGlobal("fetch", fetchMock);

    const text = await transcribeAudio({
      base64: "AA==",
      mimeType: "audio/ogg",
      model: GEMINI_MODELS.free,
      timeoutMs: 1_000,
    });

    expect(text).toBe("نص");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
