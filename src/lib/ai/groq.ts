/**
 * Groq client (OpenAI-compatible chat completions), text only.
 *
 * Used as the fast path for everyday chat and as a text fallback; never for
 * voice, images or brain tool-calling. The transport is shared with
 * OpenRouter (`openai-compatible.ts`), the key is passed in by the router and
 * never logged here.
 */

import { ENV_DEFAULTS } from "@/lib/contracts/env";
import type { GeminiTurn } from "@/lib/contracts/gemini";

import { chatCompletion, type ChatCompletionResult } from "./openai-compatible";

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

export type GroqChatResult = ChatCompletionResult;

export async function groqChat(input: GroqChatInput): Promise<GroqChatResult> {
  return chatCompletion({
    provider: "Groq",
    apiKey: input.apiKey,
    baseUrl: input.baseUrl ?? ENV_DEFAULTS.groqBaseUrl,
    model: input.model,
    systemPrompt: input.systemPrompt,
    history: input.history,
    userMessage: input.userMessage,
    timeoutMs: input.timeoutMs,
    ...(input.maxOutputTokens ? { maxOutputTokens: input.maxOutputTokens } : {}),
    ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
  });
}
