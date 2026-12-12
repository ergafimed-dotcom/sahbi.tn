/**
 * Groq client (OpenAI-compatible chat completions), text only.
 *
 * Used as an optional fast/fallback path for text tasks; never for voice,
 * images or brain tool-calling. The key is passed in by the router and never
 * logged here.
 */

import { ENV_DEFAULTS } from "@/lib/contracts/env";
import { AppError } from "@/lib/contracts/errors";
import type { GeminiTurn } from "@/lib/contracts/gemini";

export interface GroqChatInput {
  apiKey: string;
  baseUrl?: string;
  model: string;
  systemPrompt: string;
  /** Oldest first, same shape as the Gemini history. */
  history: GeminiTurn[];
  userMessage: string;
  timeoutMs: number;
  maxOutputTokens?: number;
  temperature?: number;
  fetchImpl?: typeof fetch;
}

export interface GroqChatResult {
  text: string;
  latencyMs: number;
  usage?: {
    promptTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

export async function groqChat(input: GroqChatInput): Promise<GroqChatResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const baseUrl = (input.baseUrl ?? ENV_DEFAULTS.groqBaseUrl).replace(/\/+$/, "");
  const startedAt = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);

  try {
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${input.apiKey}`,
        "content-type": "application/json",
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
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 300);
      throw new AppError("LLM_ERROR", `Groq request failed with HTTP ${response.status}.`, {
        retryable: response.status === 429 || response.status >= 500,
        context: { status: response.status, model: input.model, detail },
      });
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
      throw new AppError("LLM_ERROR", "Groq returned an empty answer.");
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
      throw new AppError("LLM_TIMEOUT", "Groq request timed out.", {
        retryable: true,
        context: { model: input.model, timeoutMs: input.timeoutMs },
        cause: error,
      });
    }
    throw new AppError("LLM_ERROR", "Groq request failed.", {
      retryable: true,
      context: { model: input.model },
      cause: error,
    });
  } finally {
    clearTimeout(timer);
  }
}
