/**
 * AI key inventory.
 *
 * Keys are read from the server environment only, are never stored in the
 * database and never appear in logs: every key gets a stable non-secret alias
 * («gemini#2», «groq#1», «openrouter#free») used by logs and billing labels.
 *
 * Every provider variable accepts a comma-separated list:
 *  - `GEMINI_API_KEYS` is an ordered pool; `GEMINI_KEY_ROLES` maps a task to a
 *    1-based position in that pool, e.g. `vision=2,audio=3,chat=1`. A task
 *    without a role uses the first key, and every key stays a fallback.
 *    Without `GEMINI_API_KEYS`, the legacy single `GEMINI_API_KEY` is the pool.
 *  - `GROQ_API_KEY` and `OPENROUTER_API_KEY` accept the same list syntax: the
 *    router tries the first key, then the next, exactly like Gemini keys.
 */

import { ENV_DEFAULTS, SERVER_ENV } from "@/lib/contracts/env";
import { parseSecretList } from "@/lib/env/list";
import { getServerEnv } from "@/lib/env/server";

import {
  DEFAULT_GROQ_MODELS,
  DEFAULT_OPENROUTER_FREE_MODELS,
  reasoningEffortFor,
  type OpenRouterModelConfig,
} from "./model-matrix";

export const AI_TASKS = [
  "vision",
  "audio",
  "chat",
  "site_chat",
  "writing",
  "drafting",
  "complex",
  "code",
] as const;
export type AiTask = (typeof AI_TASKS)[number];

export function isAiTask(value: string): value is AiTask {
  return (AI_TASKS as readonly string[]).includes(value);
}

export interface GeminiKey {
  /** Stable, non-secret label («gemini#2»). */
  alias: string;
  value: string;
}

/** One key and its non-secret alias (used for billing labels). */
export interface ProviderKey {
  alias: string;
  value: string;
}

export interface GroqConfig {
  /** Ordered keys: `groq#1`, `groq#2`... tried in order. */
  keys: ProviderKey[];
  baseUrl: string;
  /**
   * Ordered text models: every key is tried on the first model, then the
   * chain moves to the next model. Never empty when the config exists.
   */
  models: string[];
}

/** OpenRouter credentials + model matrix (at least one model is set). */
export interface OpenRouterConfig {
  /** Ordered keys; every model is tried on each key before moving on. */
  apiKeys: string[];
  baseUrl: string;
  /** Ordered `:free` models with the options each one needs to answer. */
  freeModels: OpenRouterModelConfig[];
  /** Regular/paid models, tried only after the free matrix. Empty = free only. */
  paidModels: string[];
}

export interface KeyPool {
  gemini: GeminiKey[];
  /** 1-based index into `gemini` per task; missing = first key. */
  roles: Partial<Record<AiTask, number>>;
  groq?: GroqConfig;
  openrouter?: OpenRouterConfig;
}

/** Stable aliases for the two OpenRouter model tiers (never the model id). */
export const OPENROUTER_KEY_ALIAS = "openrouter#1";
export const OPENROUTER_FREE_ALIAS = "openrouter#free";

/** Ordered, de-duplicated Gemini keys; falls back to the single legacy key. */
export function parseGeminiKeys(
  raw: string | undefined,
  fallback: string | undefined,
): GeminiKey[] {
  const values = parseSecretList(raw);
  if (values.length === 0) values.push(...parseSecretList(fallback));
  return values.map((value, index) => ({ alias: `gemini#${index + 1}`, value }));
}

/** Aliased provider keys («groq#1», «groq#2»...) from a comma-separated list. */
export function parseProviderKeys(prefix: string, raw: string | undefined): ProviderKey[] {
  return parseSecretList(raw).map((value, index) => ({
    alias: `${prefix}#${index + 1}`,
    value,
  }));
}

/** Parses `role=index` pairs, ignoring unknown roles and out-of-range indexes. */
export function parseRoleMap(
  raw: string | undefined,
  keyCount: number,
): Partial<Record<AiTask, number>> {
  const roles: Partial<Record<AiTask, number>> = {};
  if (!raw || keyCount === 0) return roles;
  for (const entry of raw.split(",")) {
    const [nameRaw, indexRaw] = entry.split("=").map((part) => part.trim());
    if (!nameRaw || !indexRaw || !isAiTask(nameRaw)) continue;
    const index = Number(indexRaw);
    if (!Number.isInteger(index) || index < 1 || index > keyCount) continue;
    roles[nameRaw] = index;
  }
  return roles;
}

/** The role's key first, then every other key in pool order. */
export function keysForTask(pool: KeyPool, task: AiTask): GeminiKey[] {
  if (pool.gemini.length === 0) return [];
  const requested = pool.roles[task];
  const primary = requested !== undefined ? requested - 1 : 0;
  const first = pool.gemini[primary] ?? pool.gemini[0]!;
  return [first, ...pool.gemini.filter((key) => key !== first)];
}

/**
 * Model ids use exactly the same list syntax as keys: comma separated, trimmed
 * and de-duplicated. Empty entries are dropped.
 */
export function parseModelList(raw: string | undefined): string[] {
  return parseSecretList(raw);
}

/** First non-empty list wins; used to keep the matrix override order explicit. */
function firstNonEmpty(...lists: readonly (readonly string[])[]): string[] {
  const found = lists.find((list) => list.length > 0);
  return found ? [...found] : [];
}

/**
 * Free models, in order: `OPENROUTER_FREE_MODELS` (list) wins over the legacy
 * `OPENROUTER_FREE_MODEL` (single), then the tested defaults. Every id gets the
 * reasoning fix it needs, even when it comes from the environment.
 */
export function resolveFreeModels(
  listRaw: string | undefined,
  singleRaw: string | undefined,
): OpenRouterModelConfig[] {
  const ids = firstNonEmpty(
    parseModelList(listRaw),
    parseModelList(singleRaw),
    DEFAULT_OPENROUTER_FREE_MODELS.map((model) => model.id),
  );
  return ids.map((id) => {
    const effort = reasoningEffortFor(id);
    return effort ? { id, reasoningEffort: effort } : { id };
  });
}

/** Paid models: environment only, so an unset variable keeps the bot free. */
export function resolvePaidModels(
  listRaw: string | undefined,
  singleRaw: string | undefined,
): string[] {
  return firstNonEmpty(parseModelList(listRaw), parseModelList(singleRaw));
}

export function readKeyPool(): KeyPool {
  const env = getServerEnv();
  const gemini = parseGeminiKeys(
    env[SERVER_ENV.geminiApiKeys],
    env[SERVER_ENV.geminiApiKey],
  );
  const roles = parseRoleMap(env[SERVER_ENV.geminiKeyRoles], gemini.length);

  const groqKeys = parseProviderKeys("groq", env[SERVER_ENV.groqApiKey]);
  const groqModels = firstNonEmpty(
    parseModelList(env[SERVER_ENV.groqModels]),
    parseModelList(env[SERVER_ENV.groqModel]),
    DEFAULT_GROQ_MODELS,
  );
  const groq: GroqConfig | undefined =
    groqKeys.length > 0 && groqModels.length > 0
      ? {
          keys: groqKeys,
          baseUrl: (env[SERVER_ENV.groqBaseUrl] ?? ENV_DEFAULTS.groqBaseUrl).replace(/\/+$/, ""),
          models: groqModels,
        }
      : undefined;

  const openrouterKeys = parseSecretList(env[SERVER_ENV.openrouterApiKey]);
  const freeModels = resolveFreeModels(
    env[SERVER_ENV.openrouterFreeModels],
    env[SERVER_ENV.openrouterFreeModel],
  );
  const paidModels = resolvePaidModels(
    env[SERVER_ENV.openrouterModels],
    env[SERVER_ENV.openrouterModel],
  );
  const openrouter: OpenRouterConfig | undefined =
    openrouterKeys.length > 0 && (freeModels.length > 0 || paidModels.length > 0)
      ? {
          apiKeys: openrouterKeys,
          baseUrl: (env[SERVER_ENV.openrouterBaseUrl] ?? ENV_DEFAULTS.openrouterBaseUrl).replace(
            /\/+$/,
            "",
          ),
          freeModels,
          paidModels,
        }
      : undefined;

  return {
    gemini,
    roles,
    ...(groq ? { groq } : {}),
    ...(openrouter ? { openrouter } : {}),
  };
}
