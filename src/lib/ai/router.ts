/**
 * Model/key routing for the AI layer.
 *
 * One task vocabulary (`vision`, `audio`, `chat`, `writing`, `drafting`,
 * `complex`) maps a request to a model and an ordered key chain. A transient
 * failure (429/quota, 5xx, timeout) moves to the next key; a bad request or a
 * truncated answer does not. The whole chain is bounded by a total budget so a
 * hanging provider can never outlive the webhook/platform limit.
 */

import { SERVER_ENV } from "@/lib/contracts/env";
import { AppError } from "@/lib/contracts/errors";
import {
  GEMINI_MODELS,
  type GeminiModelId,
  type GenerateReplyInput,
  type GenerateReplyResult,
} from "@/lib/contracts/gemini";
import { getServerEnv } from "@/lib/env/server";
import { generateReply } from "@/lib/gemini/client";

import { groqChat } from "./groq";
import { keysForTask, readKeyPool, type AiTask, type KeyPool } from "./keys";

export type AiProvider = "gemini" | "groq";

/** What a call was served by: enough for logs and billing, never the key. */
export interface AiTargetSummary {
  task: AiTask;
  provider: AiProvider;
  model: string;
  keyAlias: string;
}

interface AiTargetIdentity {
  task: AiTask;
  /** Non-secret alias for logs and billing labels. */
  keyAlias: string;
  apiKey: string;
  baseUrl: string;
}

export type AiTarget =
  | (AiTargetIdentity & { provider: "gemini"; model: GeminiModelId })
  | (AiTargetIdentity & { provider: "groq"; model: string });

export interface AiAttempt {
  target: AiTargetSummary;
  ok: boolean;
  latencyMs: number;
}

export interface AttemptBudget {
  /** Time left before the whole fallback chain must stop. */
  remainingMs?: number;
  /** Timeout to give this attempt. */
  timeoutMs?: number;
}

export interface FallbackOptions {
  targets?: readonly AiTarget[];
  /** Hard cap for the whole chain (all attempts). */
  maxTotalMs?: number;
  /** Cap for one attempt so a hanging key leaves room for the next. */
  attemptTimeoutMs?: number;
  onAttempt?: (attempt: AiAttempt) => void;
}

const TASK_MODELS: Record<AiTask, GeminiModelId> = {
  vision: GEMINI_MODELS.free,
  audio: GEMINI_MODELS.transcribe,
  chat: GEMINI_MODELS.free,
  writing: GEMINI_MODELS.free,
  drafting: GEMINI_MODELS.free,
  complex: GEMINI_MODELS.free,
};

/** Tasks a text-only Groq model may serve (never voice, images or tools). */
const GROQ_TASKS: ReadonlySet<AiTask> = new Set(["chat", "writing", "drafting", "complex"]);

function summarize(target: AiTarget): AiTargetSummary {
  return {
    task: target.task,
    provider: target.provider,
    model: target.model,
    keyAlias: target.keyAlias,
  };
}

/** Ordered targets for one task: role key first, then the pool, then Groq. */
export function targetsFromPool(
  pool: KeyPool,
  task: AiTask,
  geminiBaseUrl: string,
): AiTarget[] {
  const baseUrl = geminiBaseUrl.replace(/\/+$/, "");
  const targets: AiTarget[] = keysForTask(pool, task).map((key) => ({
    task,
    provider: "gemini",
    model: TASK_MODELS[task],
    keyAlias: key.alias,
    apiKey: key.value,
    baseUrl,
  }));
  if (pool.groq && GROQ_TASKS.has(task)) {
    targets.push({
      task,
      provider: "groq",
      model: pool.groq.model,
      keyAlias: pool.groq.alias,
      apiKey: pool.groq.apiKey,
      baseUrl: pool.groq.baseUrl,
    });
  }
  return targets;
}

/** Targets for one task from the live environment. */
export function aiTargets(task: AiTask): AiTarget[] {
  const env = getServerEnv();
  return targetsFromPool(readKeyPool(), task, env[SERVER_ENV.geminiBaseUrl]);
}

/**
 * Only transient failures move to the next key: quota/429, 5xx, timeout.
 * A bad request (400) or a truncated answer is not fixed by another key.
 */
export function shouldFallback(error: unknown): boolean {
  if (!(error instanceof AppError)) return false;
  if (!error.retryable) return false;
  return error.context.reason !== "max_tokens";
}

export async function runWithFallback<T>(
  task: AiTask,
  run: (target: AiTarget, budget: AttemptBudget) => Promise<T>,
  options: FallbackOptions = {},
): Promise<T> {
  const targets = options.targets ?? aiTargets(task);
  if (targets.length === 0) {
    throw new AppError("ENV_MISSING", "No AI key is configured for this task.", {
      context: { task },
    });
  }

  const deadline = options.maxTotalMs !== undefined ? Date.now() + options.maxTotalMs : null;
  let lastError: unknown;

  for (const target of targets) {
    const remainingMs = deadline === null ? undefined : deadline - Date.now();
    if (remainingMs !== undefined && remainingMs <= 0) break;
    const timeoutMs =
      remainingMs === undefined
        ? options.attemptTimeoutMs
        : Math.min(remainingMs, options.attemptTimeoutMs ?? remainingMs);
    if (timeoutMs !== undefined && timeoutMs <= 0) break;

    const startedAt = Date.now();
    try {
      const value = await run(target, { remainingMs, timeoutMs });
      options.onAttempt?.({
        target: summarize(target),
        ok: true,
        latencyMs: Date.now() - startedAt,
      });
      return value;
    } catch (error) {
      options.onAttempt?.({
        target: summarize(target),
        ok: false,
        latencyMs: Date.now() - startedAt,
      });
      lastError = error;
      if (!shouldFallback(error)) throw error;
    }
  }

  throw (
    lastError ??
    new AppError("LLM_TIMEOUT", "The AI time budget is exhausted.", {
      retryable: true,
      context: { task },
    })
  );
}

/**
 * Compact billing/log label: base · task/provider/model/keyAlias (+n fallback).
 * Contains no secret, only aliases.
 */
export function describeAttempts(base: string, attempts: readonly AiAttempt[]): string {
  if (attempts.length === 0) return base;
  const last =
    [...attempts].reverse().find((attempt) => attempt.ok) ??
    attempts[attempts.length - 1]!;
  const failures = attempts.filter((attempt) => !attempt.ok).length;
  const suffix = failures > 0 ? ` (+${failures} fallback)` : "";
  return `${base} · ${last.target.task}/${last.target.provider}/${last.target.model}/${last.target.keyAlias}${suffix}`.slice(
    0,
    220,
  );
}

export interface TextFallbackResult {
  text: string;
  latencyMs: number;
  usage?: GenerateReplyResult["usage"];
  target: AiTargetSummary;
}

/**
 * Text-only generation with key/model fallback. Groq may serve text tasks;
 * it is never used for the brain (which needs function calling), voice or
 * images.
 */
export async function generateTextWithFallback(
  task: AiTask,
  input: Omit<GenerateReplyInput, "model">,
  options: Omit<FallbackOptions, "targets"> = {},
): Promise<TextFallbackResult> {
  let served: AiTargetSummary | null = null;

  const result = await runWithFallback(
    task,
    async (target, budget) => {
      served = summarize(target);
      const timeoutMs = budget.timeoutMs ?? input.timeoutMs;
      if (target.provider === "groq") {
        const answer = await groqChat({
          apiKey: target.apiKey,
          baseUrl: target.baseUrl,
          model: target.model,
          systemPrompt: input.systemPrompt,
          history: input.history,
          userMessage: input.userMessage,
          timeoutMs,
          ...(input.maxOutputTokens ? { maxOutputTokens: input.maxOutputTokens } : {}),
        });
        return { text: answer.text, latencyMs: answer.latencyMs, usage: answer.usage };
      }

      const answer = await generateReply({
        ...input,
        model: target.model,
        timeoutMs,
        credential: { apiKey: target.apiKey, baseUrl: target.baseUrl },
      });
      return { text: answer.text, latencyMs: answer.latencyMs, usage: answer.usage };
    },
    {
      maxTotalMs: input.timeoutMs,
      attemptTimeoutMs: Math.max(5_000, Math.ceil(input.timeoutMs / 2)),
      ...options,
    },
  );

  return { ...result, target: served! };
}
