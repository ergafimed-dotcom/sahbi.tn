/**
 * In-process cache for the active compass.
 *
 * The prompt builder needs the compass on every turn, but the value changes at
 * most once a day: one RPC per instance per TTL (default 5 min) is enough.
 * Disabled learning or any read error returns the last known value, then null:
 * a learning outage must never break a reply.
 */

import { learningCompassTtlSeconds, learningEnabled } from "./enabled";
import { createSupabaseLearningStore, type LearningStore } from "./store";

interface CachedCompass {
  value: string | null;
  at: number;
}

let cache: CachedCompass | null = null;

export interface CompassOptions {
  store?: LearningStore;
  enabled?: boolean;
  /** Injected clock for the tests. */
  now?: number;
}

export async function activeCompass(options: CompassOptions = {}): Promise<string | null> {
  const enabled = options.enabled ?? learningEnabled();
  if (!enabled) return null;

  const now = options.now ?? Date.now();
  const ttlMs = learningCompassTtlSeconds() * 1000;
  if (cache && now - cache.at < ttlMs) return cache.value;

  try {
    const store = options.store ?? createSupabaseLearningStore();
    const record = await store.readCompass();
    const value = record?.compass.trim() ?? "";
    cache = { value: value.length > 0 ? value : null, at: now };
    return cache.value;
  } catch {
    return cache?.value ?? null;
  }
}

/** Drops the cache (tests, or after a learning tick writes a new compass). */
export function resetCompassCache(): void {
  cache = null;
}
