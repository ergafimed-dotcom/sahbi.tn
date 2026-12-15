/**
 * Shared OpenAI-compatible chat completions client (`/chat/completions`).
 *
 * Groq and OpenRouter expose the same request/response shape, so the transport
 * lives here once: authentication, timeouts, bounded error details and usage
 * mapping. Provider-specific files only decide the label and the extra
 * headers. The key is passed in by the router and never logged.
 *
 * Retryable statuses are the ones another key, model or provider can fix:
 * expired/invalid credentials (401), missing credits (402), unknown model
 * (404), throttling (408/409/429) and provider outages (5xx). A malformed
 * request (400/422) is not fixed by falling back and stops the chain.
 */

import { AppError } from "@/lib/contracts/errors";
import type { GeminiTurn } from "@/lib/contracts/gemini";

export interface ChatCompletionInput {
  /** Human label used in error messages («Groq», «OpenRouter»). */
  provider: string;
  apiKey: string;
  baseUrl: string;
  model: string;
  systemPrompt: string;
  /** Oldest first, same shape as the Gemini history. */
  history: GeminiTurn[];
  userMessage: string;
  timeoutMs: number;
  maxOutputTokens?: number;
  temperature?: number;
  /**
   * Extra provider body fields, merged as-is (e.g. `reasoning: { effort }`).
   * Never carries model, messages or secrets.
   */
  extraBody?: Record<string, unknown>;
  /** Extra HTTP headers (OpenRouter attribution...), never secrets. */
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

export interface ChatCompletionResult {
  text: string;
  latencyMs: number;
  usage?: {
    promptTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

/** Statuses where another target can succeed. */
export function isTransientStatus(status: number): boolean {
  return (
    status === 401 ||
    status === 402 ||
    status === 404 ||
    status === 408 ||
    status === 409 ||
    status === 429 ||
    status >= 500
  );
}

export async function chatCompletion(
  input: ChatCompletionInput,
): Promise<ChatCompletionResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const baseUrl = input.baseUrl.replace(/\/+$/, "");
  const startedAt = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);

  try {
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${input.apiKey}`,
        "content-type": "application/json",
        ...input.headers,
      },
      body: JSON.stringify({
        model: input.model,
        messages: [
          { role: "system", content: input.systemPrompt },
          ...input.history.map((turn) => ({
            role: turn.role === "model" ? "assistant" : "user",
            content: turn.text,
          })),
          { role: "user", content: input.userMessage },
        ],
        ...(input.maxOutputTokens ? { max_tokens: input.maxOutputTokens } : {}),
        ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
        ...input.extraBody,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 300);
      throw new AppError(
        "LLM_ERROR",
        `${input.provider} request failed with HTTP ${response.status}.`,
        {
          retryable: isTransientStatus(response.status),
          context: { status: response.status, model: input.model, detail },
        },
      );
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
    };
    const text = (payload.choices?.[0]?.message?.content ?? "").trim();
    if (text.length === 0) {
      // Reasoning models can spend the whole budget on hidden thinking and
      // come back with no content at all. Nothing is left for the person, so
      // this is worth another target (paid model, then Gemini) instead of
      // ending the turn.
      throw new AppError("LLM_ERROR", `${input.provider} returned an empty answer.`, {
        retryable: true,
        context: { model: input.model, reason: "empty_answer" },
      });
    }

    return {
      text,
      latencyMs: Date.now() - startedAt,
      usage: payload.usage
        ? {
            promptTokens: payload.usage.prompt_tokens,
            outputTokens: payload.usage.completion_tokens,
            totalTokens: payload.usage.total_tokens,
          }
        : undefined,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (controller.signal.aborted) {
      throw new AppError("LLM_TIMEOUT", `${input.provider} request timed out.`, {
        retryable: true,
        context: { model: input.model, timeoutMs: input.timeoutMs },
        cause: error,
      });
    }
    throw new AppError("LLM_ERROR", `${input.provider} request failed.`, {
      retryable: true,
      context: { model: input.model },
      cause: error,
    });
  } finally {
    clearTimeout(timer);
  }
}
