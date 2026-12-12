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
  /**
   * Dedicated speech-to-text model. Measured on a 5 s WhatsApp-style OGG
   * Opus clip: ~0.5-1.8 s, versus 35-45 s+ (often timing out) with
   * flash-lite. Never use a chat model for voice transcription.
   */
  transcribe: "gemini-3.5-transcribe",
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
  /** Native tool calling: the model asks the server to run one tool. */
  functionCall?: { name: string; args?: Record<string, unknown> };
  /** Native tool calling: the server returns the tool's real result. */
  functionResponse?: { name: string; response: Record<string, unknown> };
  /** Opaque signature Gemini 3 attaches to functionCall parts. */
  thoughtSignature?: string;
}

/**
 * One tool the model may call. `parameters` is a JSON-Schema object; the
 * phone / user id is NEVER part of it: identity is injected server-side.
 */
export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface GeminiContent {
  role?: "user" | "model";
  parts?: GeminiPart[];
}

export interface GeminiGenerateContentRequest {
  systemInstruction?: { parts: GeminiPart[] };
  contents: GeminiContent[];
  tools?: Array<{ functionDeclarations: GeminiFunctionDeclaration[] }>;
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

/** One tool call the model requested, with its already-parsed arguments. */
export interface GeminiFunctionCall {
  name: string;
  args: Record<string, unknown>;
  /**
   * Opaque token Gemini 3 requires when the call is echoed back with its
   * result. Dropping it makes the next request fail with HTTP 400.
   */
  thoughtSignature?: string;
}

/**
 * One raw `generateContent` turn: the caller owns the conversation contents,
 * which is what makes native function calling possible (the model turn with
 * its functionCall parts must be sent back with the functionResponse parts).
 */
export interface ContentTurnInput {
  model: GeminiModelId;
  systemPrompt: string;
  contents: GeminiContent[];
  tools?: GeminiFunctionDeclaration[];
  timeoutMs: number;
  maxOutputTokens?: number;
  temperature?: number;
}

export interface ContentTurnResult {
  /** Joined text parts; "" when the model only asked for tools. */
  text: string;
  functionCalls: GeminiFunctionCall[];
  model: GeminiModelId;
  latencyMs: number;
  finishReason?: string;
  usage?: {
    promptTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}
