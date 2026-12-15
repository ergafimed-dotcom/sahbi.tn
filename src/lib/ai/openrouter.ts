/**
 * OpenRouter client (OpenAI-compatible chat completions), text only.
 *
 * Serves the long/code/research tasks. The router builds one target per model:
 * the free route (`:free`) first, then the configured regular model, so a
 * saturated free pool never blocks the answer. Attribution headers are the
 * public app URL, never a secret.
 */

import { ENV_DEFAULTS } from "@/lib/contracts/env";
import type { GeminiTurn } from "@/lib/contracts/gemini";

import type { ReasoningEffort } from "./model-matrix";
import { chatCompletion, type ChatCompletionResult } from "./openai-compatible";

/** Public attribution required by OpenRouter's free tier. */
const OPENROUTER_HEADERS = {
  "HTTP-Referer": "https://sahbi.tn",
  "X-Title": "Sahbi",
} as const;

export interface OpenRouterChatInput {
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
  /**
   * Sent as `reasoning: { effort }` for models that otherwise spend the whole
   * budget on hidden thinking and answer with no content at all.
   */
  reasoningEffort?: ReasoningEffort;
  fetchImpl?: typeof fetch;
}

export type OpenRouterChatResult = ChatCompletionResult;

export async function openRouterChat(
  input: OpenRouterChatInput,
): Promise<OpenRouterChatResult> {
  return chatCompletion({
    provider: "OpenRouter",
    apiKey: input.apiKey,
    baseUrl: input.baseUrl ?? ENV_DEFAULTS.openrouterBaseUrl,
    model: input.model,
    systemPrompt: input.systemPrompt,
    history: input.history,
    userMessage: input.userMessage,
    timeoutMs: input.timeoutMs,
    ...(input.maxOutputTokens ? { maxOutputTokens: input.maxOutputTokens } : {}),
    ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
    ...(input.reasoningEffort
      ? { extraBody: { reasoning: { effort: input.reasoningEffort } } }
      : {}),
    headers: OPENROUTER_HEADERS,
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
  });
}
