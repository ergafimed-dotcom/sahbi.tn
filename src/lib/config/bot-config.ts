/**
 * Dynamic bot configuration.
 *
 * Reads `bot_config` through `bot_config_get()` (service role) with a short
 * in-process cache, and always falls back to the defaults below when the table
 * is missing, empty or unreachable. The defaults mirror the 0022 seed.
 *
 * Server-only: never import this from a client component.
 */

import type { BotCopy, BotConfigView, BotPersona } from "@/lib/contracts/bot";
import { logger } from "@/lib/logger";
import { getSupabaseAdmin } from "@/lib/supabase/client";

import { DEFAULT_BOT_CONFIG } from "./defaults";

export { DEFAULT_BOT_CONFIG };

const CACHE_TTL_MS = 60_000;

let cache: { at: number; value: Record<string, unknown> } | null = null;

function merge(remote: Record<string, unknown>): Record<string, unknown> {
  return { ...DEFAULT_BOT_CONFIG, ...remote };
}

/**
 * Whole configuration, cached for a minute. Any failure returns the defaults:
 * a database blip must never break a reply.
 */
export async function getBotConfig(): Promise<Record<string, unknown>> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;

  try {
    const { data, error } = await getSupabaseAdmin().rpc("bot_config_get");
    if (error) throw new Error(error.message);
    if (data && typeof data === "object" && !Array.isArray(data)) {
      const value = merge(data as Record<string, unknown>);
      cache = { at: Date.now(), value };
      return value;
    }
  } catch (error) {
    logger.warn("bot_config.unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return merge({});
}

/** Upserts one key and refreshes the cache. Admin endpoint only. */
export async function setBotConfig(
  key: string,
  value: unknown,
): Promise<{ key: string; value: unknown; updatedAt: string }> {
  const { data, error } = await getSupabaseAdmin().rpc("bot_config_set", {
    p_key: key,
    p_value: value,
  });
  if (error) throw new Error(error.message);
  cache = null;
  return data as { key: string; value: unknown; updatedAt: string };
}

/** Test/admin helper: forget the cached copy. */
export function clearBotConfigCache(): void {
  cache = null;
}

export function botConfigNumber(
  config: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const value = config[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** String or array-of-strings setting, with a safe fallback. */
export function botConfigStrings(
  config: Record<string, unknown>,
  key: string,
  fallback: readonly string[],
): string[] {
  const value = config[key];
  if (Array.isArray(value)) {
    const strings = value.filter(
      (item): item is string => typeof item === "string" && item.trim().length > 0,
    );
    if (strings.length > 0) return strings;
  }
  if (typeof value === "string" && value.trim().length > 0) return [value];
  return [...fallback];
}

export function botPersona(config: Record<string, unknown>): BotPersona {
  const text = (key: string): string | undefined => {
    const value = config[key];
    return typeof value === "string" && value.trim().length > 0 ? value : undefined;
  };
  return {
    name: text("persona.name"),
    meaning: text("persona.meaning"),
    identity: text("persona.identity"),
    tone: text("persona.tone"),
    language: text("persona.language"),
  };
}

export function botCopy(config: Record<string, unknown>): BotCopy {
  const text = (key: string): string | undefined => {
    const value = config[key];
    return typeof value === "string" && value.trim().length > 0 ? value : undefined;
  };
  return {
    welcome: text("copy.welcome"),
    lowCredits: text("copy.low_credits"),
    outOfCredits: text("copy.out_of_credits"),
    featureLocked: text("copy.feature_locked"),
    upsell: text("copy.upsell"),
    referralReward: text("copy.referral_reward"),
    referralCapped: text("copy.referral_capped"),
    arabicInvite: text("copy.arabic_invite"),
    promo: text("copy.promo"),
    promoDetail: text("copy.promo_detail"),
    promoStartedAt: text("copy.promo_started_at"),
    promoUntil: text("copy.promo_until"),
  };
}

export function botConfigView(config: Record<string, unknown>): BotConfigView {
  return { persona: botPersona(config), copy: botCopy(config) };
}
