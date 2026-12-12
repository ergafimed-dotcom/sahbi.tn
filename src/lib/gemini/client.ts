/**
 * Gemini REST client for `models/{model}:generateContent`.
 * Server-only: the API key is read lazily from the server env.
 */

import { z } from "zod";

import { SERVER_ENV } from "@/lib/contracts/env";
import { AppError } from "@/lib/contracts/errors";
import type {
  ContentTurnInput,
  ContentTurnResult,
  GeminiContent,
  GeminiFunctionCall,
  GeminiGenerateContentRequest,
  GeminiModelId,
  GeminiTurn,
  GenerateReplyInput,
  GenerateReplyResult,
} from "@/lib/contracts/gemini";
import { getServerEnv } from "@/lib/env/server";

const geminiPartSchema = z.object({
  text: z.string().optional(),
  inlineData: z
    .object({ mimeType: z.string().optional(), data: z.string().optional() })
    .optional(),
  functionCall: z
    .object({ name: z.string(), args: z.record(z.string(), z.unknown()).optional() })
    .optional(),
  functionResponse: z
    .object({ name: z.string(), response: z.record(z.string(), z.unknown()).optional() })
    .optional(),
  thoughtSignature: z.string().optional(),
});

const geminiContentSchema = z.object({
  role: z.enum(["user", "model"]).optional(),
  parts: z.array(geminiPartSchema).optional(),
});

const geminiResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: geminiContentSchema.optional(),
        finishReason: z.string().optional(),
      }),
    )
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().optional(),
      candidatesTokenCount: z.number().optional(),
      totalTokenCount: z.number().optional(),
    })
    .optional(),
  error: z
    .object({
      code: z.number().optional(),
      message: z.string().optional(),
      status: z.string().optional(),
    })
    .optional(),
});

type GeminiResponse = z.infer<typeof geminiResponseSchema>;

/**
 * Turns contract history into valid Gemini `contents`: drops leading model
 * turns, empty turns and merges consecutive same-role turns so the API always
 * receives an alternating conversation that ends with the user message.
 */
export function buildContents(history: GeminiTurn[], userMessage: string): GeminiContent[] {
  const trimmedMessage = userMessage.trim();
  if (trimmedMessage.length === 0) {
    throw new AppError("LLM_ERROR", "Cannot generate a reply for an empty message.");
  }

  const turns: GeminiTurn[] = [...history, { role: "user", text: trimmedMessage }];
  const contents: GeminiContent[] = [];

  for (const turn of turns) {
    const text = turn.text.trim();
    if (text.length === 0) continue;
    if (contents.length === 0 && turn.role === "model") continue;

    const previous = contents[contents.length - 1];
    if (previous?.role === turn.role) {
      const existing = (previous.parts ?? []).map((part) => part.text ?? "").join("");
      previous.parts = [{ text: existing.length > 0 ? `${existing}\n\n${text}` : text }];
      continue;
    }

    contents.push({ role: turn.role, parts: [{ text }] });
  }

  return contents;
}

function mapUsage(response: GeminiResponse): GenerateReplyResult["usage"] {
  const metadata = response.usageMetadata;
  if (!metadata) return undefined;
  return {
    promptTokens: metadata.promptTokenCount,
    outputTokens: metadata.candidatesTokenCount,
    totalTokens: metadata.totalTokenCount,
  };
}

/** A cut answer is worse than an honest error: never return it silently. */
function assertComplete(response: GeminiResponse, model: GeminiModelId): void {
  if (response.candidates?.[0]?.finishReason === "MAX_TOKENS") {
    throw new AppError("LLM_ERROR", "Gemini output was truncated (MAX_TOKENS).", {
      retryable: true,
      context: { model, reason: "max_tokens" },
    });
  }
}

function joinedText(response: GeminiResponse): string {
  return (response.candidates?.[0]?.content?.parts ?? [])
    .map((part) => part.text ?? "")
    .join("")
    .trim();
}

/**
 * «audio/ogg; codecs=opus» -> «audio/ogg»: the Gemini API wants the base
 * media type, and Meta sends parameterised types for WhatsApp media.
 */
function baseMimeType(mimeType: string): string {
  return mimeType.split(";")[0]?.trim().toLowerCase() || mimeType;
}

/** A resolved Gemini credential from the key pool (never logged). */
export interface GeminiCredential {
  apiKey?: string;
  baseUrl?: string;
}

/** Shared HTTP call: timeout, status, schema and error-payload handling. */
async function requestGemini(input: {
  model: GeminiModelId;
  body: GeminiGenerateContentRequest;
  timeoutMs: number;
  credential?: GeminiCredential;
}): Promise<{ data: GeminiResponse; latencyMs: number }> {
  const env = getServerEnv();
  const baseUrl = (input.credential?.baseUrl ?? env[SERVER_ENV.geminiBaseUrl]).replace(
    /\/+$/,
    "",
  );
  const apiKey = input.credential?.apiKey ?? env[SERVER_ENV.geminiApiKey];
  const startedAt = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);

  try {
    const response = await fetch(`${baseUrl}/models/${input.model}:generateContent`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(input.body),
      signal: controller.signal,
    });

    if (!response.ok) {
      // The API's own message is what makes a 400 fixable: keep a bounded
      // copy in the error context (never the key, only the payload shape).
      const detail = (await response.text().catch(() => "")).slice(0, 600);
      throw new AppError("LLM_ERROR", `Gemini request failed with HTTP ${response.status}.`, {
        retryable: response.status === 429 || response.status >= 500,
        context: { status: response.status, model: input.model, detail },
      });
    }

    const payload: unknown = await response.json();
    const parsed = geminiResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw new AppError("LLM_ERROR", "Gemini returned an unexpected response shape.", {
        context: { model: input.model },
        cause: parsed.error,
      });
    }
    const data = parsed.data;

    if (data.error) {
      throw new AppError("LLM_ERROR", "Gemini returned an error payload.", {
        context: {
          status: data.error.code ?? response.status,
          apiStatus: data.error.status,
          model: input.model,
        },
      });
    }

    return { data, latencyMs: Date.now() - startedAt };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (controller.signal.aborted) {
      throw new AppError("LLM_TIMEOUT", "Gemini request timed out.", {
        retryable: true,
        context: { model: input.model, timeoutMs: input.timeoutMs },
        cause: error,
      });
    }
    throw new AppError("LLM_ERROR", "Gemini request failed.", {
      retryable: true,
      context: { model: input.model },
      cause: error,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Calls Gemini and returns the joined text reply, latency and token usage. */
export async function generateReply(
  input: GenerateReplyInput & { credential?: GeminiCredential },
): Promise<GenerateReplyResult> {
  const body: GeminiGenerateContentRequest = {
    systemInstruction: { parts: [{ text: input.systemPrompt }] },
    contents: buildContents(input.history, input.userMessage),
    generationConfig: {
      temperature: 0.7,
      // A cap, not a target: long code answers must not be cut mid-tag.
      maxOutputTokens: input.maxOutputTokens ?? 4096,
    },
  };

  const { data, latencyMs } = await requestGemini({
    model: input.model,
    body,
    timeoutMs: input.timeoutMs,
    credential: input.credential,
  });

  assertComplete(data, input.model);

  const blockReason = data.promptFeedback?.blockReason;
  if (blockReason) {
    throw new AppError("LLM_ERROR", "Gemini blocked the prompt.", {
      context: { blockReason, model: input.model },
    });
  }

  const text = joinedText(data);
  if (text.length === 0) {
    throw new AppError("LLM_ERROR", "Gemini returned an empty reply.", {
      context: { model: input.model, finishReason: data.candidates?.[0]?.finishReason },
    });
  }

  return { text, model: input.model, latencyMs, usage: mapUsage(data) };
}

/**
 * Reads an inbound document/image (or plain text) with Gemini's multimodal
 * input and returns the model's answer text.
 */
export async function analyzeDocument(input: {
  base64?: string;
  text?: string;
  mimeType: string;
  prompt: string;
  model: GeminiModelId;
  timeoutMs?: number;
  credential?: GeminiCredential;
}): Promise<string> {
  const parts: GeminiGenerateContentRequest["contents"][number]["parts"] = [];
  if (input.base64) {
    parts.push({
      inlineData: { mimeType: baseMimeType(input.mimeType), data: input.base64 },
    });
  }
  if (input.text) parts.push({ text: input.text.slice(0, 30_000) });
  parts.push({ text: input.prompt });

  const body: GeminiGenerateContentRequest = {
    contents: [{ role: "user", parts }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 4096 },
  };
  const { data } = await requestGemini({
    model: input.model,
    body,
    timeoutMs: input.timeoutMs ?? 60_000,
    credential: input.credential,
  });
  assertComplete(data, input.model);
  const text = joinedText(data);
  if (text.length === 0) {
    throw new AppError("LLM_ERROR", "Gemini returned an empty document analysis.");
  }
  return text;
}

/**
 * One raw turn with optional native function calling.
 *
 * Unlike `generateReply`, an empty text is NOT an error when the model asked
 * for tools: the brain then executes them and sends the results back.
 */
export async function generateContentTurn(
  input: ContentTurnInput & { credential?: GeminiCredential },
): Promise<ContentTurnResult> {
  const body: GeminiGenerateContentRequest = {
    systemInstruction: { parts: [{ text: input.systemPrompt }] },
    contents: input.contents,
    ...(input.tools && input.tools.length > 0
      ? { tools: [{ functionDeclarations: input.tools }] }
      : {}),
    generationConfig: {
      temperature: input.temperature ?? 0.6,
      maxOutputTokens: input.maxOutputTokens ?? 4096,
    },
  };

  const { data, latencyMs } = await requestGemini({
    model: input.model,
    body,
    timeoutMs: input.timeoutMs,
    credential: input.credential,
  });

  const candidate = data.candidates?.[0];
  const functionCalls: GeminiFunctionCall[] = (candidate?.content?.parts ?? [])
    .filter((part) => Boolean(part.functionCall?.name))
    .map((part) => ({
      name: part.functionCall!.name,
      args: part.functionCall!.args ?? {},
      // Gemini 3 requires this opaque token when the call is echoed back.
      ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {}),
    }));

  // A truncated TEXT answer is unusable, but a truncated tool request is not:
  // the call parts are already complete.
  if (candidate?.finishReason === "MAX_TOKENS" && functionCalls.length === 0) {
    throw new AppError("LLM_ERROR", "Gemini output was truncated (MAX_TOKENS).", {
      retryable: true,
      context: { model: input.model },
    });
  }

  const blockReason = data.promptFeedback?.blockReason;
  if (blockReason) {
    throw new AppError("LLM_ERROR", "Gemini blocked the prompt.", {
      context: { blockReason, model: input.model },
    });
  }

  const text = joinedText(data);
  if (text.length === 0 && functionCalls.length === 0) {
    throw new AppError("LLM_ERROR", "Gemini returned an empty turn.", {
      context: { model: input.model, finishReason: candidate?.finishReason },
    });
  }

  return {
    text,
    functionCalls,
    model: input.model,
    latencyMs,
    finishReason: candidate?.finishReason,
    usage: mapUsage(data),
  };
}

/**
 * Total budget for one voice transcription (all attempts included).
 * The dedicated transcribe model answers a short voice note in ~1 s, so
 * 15 s is generous while keeping a failed note from freezing the chat.
 */
export const TRANSCRIBE_TIMEOUT_MS = 15_000;

/**
 * Transcribes a short audio clip with Gemini's multimodal input.
 *
 * `timeoutMs` is the TOTAL budget (default 40 s), not a per-attempt timeout:
 * a stalled provider can never hold the background webhook work past the
 * platform limit (`maxDuration`). A transient failure gets one second chance
 * only when the remaining budget can still cover a meaningful attempt.
 */
export async function transcribeAudio(input: {
  base64: string;
  mimeType: string;
  model: GeminiModelId;
  timeoutMs?: number;
  credential?: GeminiCredential;
}): Promise<string> {
  const body: GeminiGenerateContentRequest = {
    contents: [
      {
        role: "user",
        parts: [
          {
            inlineData: {
              mimeType: baseMimeType(input.mimeType),
              data: input.base64,
            },
          },
          {
            text: [
              "Transcris fidèlement cet audio dans sa langue d'origine (darja tunisienne incluse).",
              "Garde exactement les nombres, montants, dates, heures, noms propres et rendez-vous.",
              "Ne traduis pas, ne résume pas, n'ajoute aucun commentaire: uniquement le texte transcrit.",
            ].join(" "),
          },
        ],
      },
    ],
    generationConfig: { temperature: 0, maxOutputTokens: 4096 },
  };

  const deadline = Date.now() + (input.timeoutMs ?? TRANSCRIBE_TIMEOUT_MS);

  const attempt = async (): Promise<string> => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new AppError("LLM_TIMEOUT", "Gemini transcription budget exhausted.", {
        retryable: false,
        context: { model: input.model },
      });
    }
    const { data } = await requestGemini({
      model: input.model,
      body,
      timeoutMs: remaining,
      credential: input.credential,
    });
    assertComplete(data, input.model);

    const text = joinedText(data);
    if (text.length === 0) {
      throw new AppError("LLM_ERROR", "Gemini returned an empty transcription.");
    }
    return text;
  };

  try {
    return await attempt();
  } catch (error) {
    if (!(error instanceof AppError) || !error.retryable) throw error;
    // A timeout already consumed the budget: do not retry it.
    if (deadline - Date.now() < 500) throw error;
    return attempt();
  }
}
