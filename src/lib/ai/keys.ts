/**
 * AI key inventory.
 *
 * Keys are read from the server environment only, are never stored in the
 * database and never appear in logs: every key gets a stable non-secret alias
 * («gemini#2», «groq#1») used by logs and billing labels.
 *
 * `GEMINI_API_KEYS` is an ordered pool (comma separated). `GEMINI_KEY_ROLES`
 * maps a task to a 1-based position in that pool, e.g.
 * `vision=2,audio=3,chat=1,writing=4,drafting=5,complex=6`. A task without a
 * role uses the first key, and every key stays available as a fallback.
 * Without `GEMINI_API_KEYS`, the legacy single `GEMINI_API_KEY` is the pool.
 */

import { ENV_DEFAULTS, SERVER_ENV } from "@/lib/contracts/env";
import { getServerEnv } from "@/lib/env/server";

export const AI_TASKS = ["vision", "audio", "chat", "writing", "drafting", "complex"] as const;
export type AiTask = (typeof AI_TASKS)[number];

export function isAiTask(value: string): value is AiTask {
  return (AI_TASKS as readonly string[]).includes(value);
}

export interface GeminiKey {
  /** Stable, non-secret label («gemini#2»). */
  alias: string;
  value: string;
}

export interface GroqConfig {
  alias: string;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface KeyPool {
  gemini: GeminiKey[];
  /** 1-based index into `gemini` per task; missing = first key. */
  roles: Partial<Record<AiTask, number>>;
  groq?: GroqConfig;
}

/** The only Groq credential, so its alias is fixed. */
export const GROQ_KEY_ALIAS = "groq#1";

/** Ordered, de-duplicated Gemini keys; falls back to the single legacy key. */
export function parseGeminiKeys(
  raw: string | undefined,
  fallback: string | undefined,
): GeminiKey[] {
  const values = (raw ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  if (values.length === 0 && fallback && fallback.trim().length > 0) {
    values.push(fallback.trim());
  }

  const seen = new Set<string>();
  const keys: GeminiKey[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    keys.push({ alias: `gemini#${keys.length + 1}`, value });
  }
  return keys;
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

export function readKeyPool(): KeyPool {
  const env = getServerEnv();
  const gemini = parseGeminiKeys(
    env[SERVER_ENV.geminiApiKeys],
    env[SERVER_ENV.geminiApiKey],
  );
  const roles = parseRoleMap(env[SERVER_ENV.geminiKeyRoles], gemini.length);

  const groqKey = env[SERVER_ENV.groqApiKey]?.trim();
  const groqModel = env[SERVER_ENV.groqModel]?.trim();
  const groq: GroqConfig | undefined =
    groqKey && groqModel
      ? {
          alias: GROQ_KEY_ALIAS,
          apiKey: groqKey,
          baseUrl: (env[SERVER_ENV.groqBaseUrl] ?? ENV_DEFAULTS.groqBaseUrl).replace(/\/+$/, ""),
          model: groqModel,
        }
      : undefined;

  return { gemini, roles, ...(groq ? { groq } : {}) };
}
