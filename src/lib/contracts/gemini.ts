/**
 * Google Gemini contracts: model routing per plan and the minimal REST shapes
 * for POST {baseUrl}/models/{model}:generateContent.
 * API reference fields we depend on: systemInstruction, contents, candidates,
 * promptFeedback, usageMetadata, error.
 */

import type { Plan } from "./domain";

export const GEMINI_MODELS = {
  free: "gemini-3.5-flash-lite",
  pro: "gemini-3.5-flash",
} as const;

export type GeminiModelId = (typeof GEMINI_MODELS)[keyof typeof GEMINI_MODELS];

export function modelForPlan(plan: Plan): GeminiModelId {
  return GEMINI_MODELS[plan];
}

export interface GeminiTurn {
  role: "user" | "model";
  text: string;
}

export interface GenerateReplyInput {
  model: GeminiModelId;
  systemPrompt: string;
  /** Oldest first. */
  history: GeminiTurn[];
  userMessage: string;
  timeoutMs: number;
  /** Output cap. Defaults to 4096; raise it for whole pages of code. */
  maxOutputTokens?: number;
}

export interface GenerateReplyResult {
  text: string;
  model: GeminiModelId;
  latencyMs: number;
  usage?: {
    promptTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

export interface GeminiPart {
  text?: string;
  /** Inline audio/image/document for multimodal requests. */
  inlineData?: { mimeType: string; data: string };
}

export interface GeminiContent {
  role?: "user" | "model";
  parts?: GeminiPart[];
}

export interface GeminiGenerateContentRequest {
  systemInstruction?: { parts: GeminiPart[] };
  contents: GeminiContent[];
  generationConfig?: {
    temperature?: number;
    maxOutputTokens?: number;
    topP?: number;
  };
}

export interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: GeminiContent;
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  error?: { code?: number; message?: string; status?: string };
}
