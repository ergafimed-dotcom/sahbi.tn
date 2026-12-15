/**
 * Learning switches, read lazily from the server environment.
 *
 * `SAHBI_LEARNING_ENABLED` defaults to false on purpose: a deploy that lands
 * before migration 0031 is applied must keep answering normally, and the
 * operator turns learning on once the SQL is in place.
 */

import { SERVER_ENV } from "@/lib/contracts/env";
import { getServerEnv } from "@/lib/env/server";

const TRUTHY = new Set(["1", "true", "yes", "on"]);

type ServerEnv = ReturnType<typeof getServerEnv>;

function readRaw(name: keyof ServerEnv): string | undefined {
  try {
    const env = getServerEnv() as ServerEnv;
    const value = env[name];
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

export function learningEnabled(): boolean {
  const raw = readRaw(SERVER_ENV.sahbiLearningEnabled);
  return raw ? TRUTHY.has(raw.trim().toLowerCase()) : false;
}

/** Compass cache lifetime in seconds (30..3600, default 300). */
export function learningCompassTtlSeconds(): number {
  const parsed = Number(readRaw(SERVER_ENV.learningCompassTtlSeconds));
  if (!Number.isFinite(parsed)) return 300;
  return Math.min(3600, Math.max(30, Math.floor(parsed)));
}

/** Cap of signals examined per tick (50..2000, default 500). */
export function learningMaxSignals(): number {
  const parsed = Number(readRaw(SERVER_ENV.learningMaxSignals));
  if (!Number.isFinite(parsed)) return 500;
  return Math.min(2000, Math.max(50, Math.floor(parsed)));
}
