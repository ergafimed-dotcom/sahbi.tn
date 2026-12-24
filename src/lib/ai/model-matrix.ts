/**
 * Model matrix: one place that decides which model serves which kind of work.
 *
 * The router already knows which *provider* to try first for a task; this file
 * supplies the ordered *models* inside a provider, so adding or demoting a
 * model never touches the routing logic:
 *
 *   fast_chat        Groq   gpt-oss-120b -> gpt-oss-20b -> Gemini Flash
 *   deep_reasoning   OpenRouter free: Nemotron 3 Ultra -> Muse Ember (low
 *                    reasoning effort) -> openrouter/free -> Gemini
 *   coding_agents    same free matrix as deep_reasoning, then Gemini
 *   multimodal       Gemini only (images/audio/files); OpenRouter vision stays
 *                    behind an explicit flag because its free providers were
 *                    saturated when tested.
 *
 * Every id below was exercised with the production keys on 2026-12-15; the
 * tested habits are encoded, not guessed:
 *   - nvidia/nemotron-3-ultra-550b-a55b:free answers with content every time
 *     (8/8, no empty answer), ~1.7-3.3 s;
 *   - meta/muse-ember-1.1:free returns an empty answer unless its hidden
 *     reasoning is kept short, so `reasoning: { effort: "low" }` is sent;
 *   - openrouter/free is a router (random free model), kept last on purpose.
 *
 * Env overrides:
 *   GROQ_MODELS               comma list, wins over GROQ_MODEL
 *   OPENROUTER_FREE_MODELS    comma list, wins over OPENROUTER_FREE_MODEL
 *   OPENROUTER_MODELS         comma list, wins over OPENROUTER_MODEL (paid)
 */

import type { AiTask } from "./keys";

/** How much hidden thinking the provider may spend before answering. */
export type ReasoningEffort = "low" | "medium" | "high";

/** Work categories the matrix is built around. */
export type ModelCategory =
  | "fast_chat"
  | "site_chat"
  | "deep_reasoning"
  | "coding_agents"
  | "multimodal";

/** One OpenRouter model with the options it needs to answer reliably. */
export interface OpenRouterModelConfig {
  id: string;
  /**
   * Sent as `reasoning: { effort }`. Only set for models that otherwise burn
   * the whole budget on hidden thinking and return an empty answer.
   */
  reasoningEffort?: ReasoningEffort;
}

/** Free OpenRouter models, in the order they are attempted. */
export const DEFAULT_OPENROUTER_FREE_MODELS: readonly OpenRouterModelConfig[] = [
  { id: "nvidia/nemotron-3-ultra-550b-a55b:free" },
  { id: "meta/muse-ember-1.1:free", reasoningEffort: "low" },
  { id: "openrouter/free" },
];

/** Free models for one task, in the order they are attempted. */
export function freeModelsForTask(
  _task: AiTask,
  models: readonly OpenRouterModelConfig[],
): OpenRouterModelConfig[] {
  return [...models];
}

/**
 * Groq text models, fastest reliable first. `llama-3.1-8b-instant` and
 * `llama-3.3-70b-versatile` are no longer served on the production keys
 * (verified on 2026-12-15), so the verified gpt-oss pair replaces them.
 */
export const DEFAULT_GROQ_MODELS: readonly string[] = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
];

/**
 * Reasoning budgets for known free models. Applied even when the id comes from
 * the environment, so an env override never loses the fix that makes the model
 * usable.
 */
export const MODEL_REASONING_EFFORT: Readonly<Record<string, ReasoningEffort>> = {
  "meta/muse-ember-1.1:free": "low",
};

/** The effort a model needs: explicit value, known table, or nothing. */
export function reasoningEffortFor(
  modelId: string,
  explicit?: ReasoningEffort,
): ReasoningEffort | undefined {
  return explicit ?? MODEL_REASONING_EFFORT[modelId];
}

/** Tasks a text-only Groq model may serve (never voice, images or tools). */
export const GROQ_TASKS: ReadonlySet<AiTask> = new Set<AiTask>([
  "chat",
  "writing",
  "drafting",
  "complex",
]);

/**
 * Tasks the free OpenRouter matrix may serve: deep reasoning and code.
 * The site chat was removed on 2026-12-16 after repeated production timeouts
 * (the matrix consumed the whole budget before Gemini could answer).
 */
export const OPENROUTER_TASKS: ReadonlySet<AiTask> = new Set<AiTask>(["complex", "code"]);

/**
 * Category served by a task. Kept explicit so a new task cannot silently get a
 * model that was never tested for it.
 */
export const TASK_CATEGORY: Record<AiTask, ModelCategory> = {
  chat: "fast_chat",
  site_chat: "site_chat",
  writing: "fast_chat",
  drafting: "fast_chat",
  complex: "deep_reasoning",
  code: "coding_agents",
  vision: "multimodal",
  audio: "multimodal",
};

/**
 * Declared matrix, for documentation and for the tests that guarantee the
 * provider order stays what the product promises.
 */
export const MODEL_MATRIX: Record<ModelCategory, readonly string[]> = {
  fast_chat: [...DEFAULT_GROQ_MODELS, "gemini-flash"],
  site_chat: ["gemini-flash"],
  deep_reasoning: [...DEFAULT_OPENROUTER_FREE_MODELS.map((model) => model.id), "gemini-flash"],
  coding_agents: [...DEFAULT_OPENROUTER_FREE_MODELS.map((model) => model.id), "gemini-flash"],
  multimodal: ["gemini-flash"],
};
