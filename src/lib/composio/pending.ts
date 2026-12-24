/**
 * Pending integration per phone, stored in Supabase (`preferences`).
 *
 * When Sahbi sends a connect link for a provider, a short-lived marker
 * remembers WHICH provider the user is linking. A bare "تم"/"done" then
 * resolves deterministically instead of reaching the language model, which
 * used to guess (and claim success without any verification).
 *
 * Serverless-safe: no local file, so the marker survives across Vercel
 * instances and works without any machine-local process.
 */

import { createSupabaseMemoryService } from "@/memory";

import { isIntegrationProvider, type IntegrationProvider } from "./integrations";

export interface PendingIntegration {
  provider: IntegrationProvider;
  requestedAt: string;
}

/** A connect link is short-lived; an older marker is stale. */
export const PENDING_TTL_MS = 30 * 60_000;

/** Internal preference key; hidden from the durable prompt block. */
export const PENDING_INTEGRATION_PREF_KEY = "internal:composio_pending";

/** Pure parser, also used by tests. */
export function parsePendingIntegration(
  raw: string | null | undefined,
  now = Date.now(),
): PendingIntegration | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  try {
    const parsed = JSON.parse(raw) as { provider?: unknown; requestedAt?: unknown };
    if (typeof parsed.provider !== "string" || !isIntegrationProvider(parsed.provider)) return null;
    if (typeof parsed.requestedAt !== "string") return null;
    const at = Date.parse(parsed.requestedAt);
    if (!Number.isFinite(at) || now - at > PENDING_TTL_MS) return null;
    return { provider: parsed.provider, requestedAt: parsed.requestedAt };
  } catch {
    return null;
  }
}

/** Remembers the provider whose connect link was just sent to this phone. */
export async function savePendingIntegration(
  phone: string,
  provider: IntegrationProvider,
): Promise<void> {
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(phone);
  const payload: PendingIntegration = { provider, requestedAt: new Date().toISOString() };
  await memory.preferences.set(user.id, PENDING_INTEGRATION_PREF_KEY, JSON.stringify(payload));
}

/** Fresh pending provider for this phone, or null (missing/stale/corrupt). */
export async function loadPendingIntegration(
  phone: string,
  now = Date.now(),
): Promise<PendingIntegration | null> {
  try {
    const memory = createSupabaseMemoryService();
    const user = await memory.accounts.getOrCreateByPhone(phone);
    const pref = await memory.preferences.get(user.id, PENDING_INTEGRATION_PREF_KEY);
    return parsePendingIntegration(pref?.value, now);
  } catch {
    return null;
  }
}

/** Drops the marker (after success, or when the user starts another link). */
export async function clearPendingIntegration(phone: string): Promise<void> {
  try {
    const memory = createSupabaseMemoryService();
    const user = await memory.accounts.getOrCreateByPhone(phone);
    await memory.preferences.remove(user.id, PENDING_INTEGRATION_PREF_KEY);
  } catch {
    // Best effort: a stale marker expires on its own after 30 minutes.
  }
}
