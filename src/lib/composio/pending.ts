/**
 * Pending integration per phone: when Sahbi sends a connect link for a
 * provider, a short-lived marker remembers WHICH provider the user is
 * linking. A bare "تم"/"done" then resolves deterministically instead of
 * reaching the language model, which used to guess (and claim success
 * without any verification). Files live in data/integrations/<digits>.json
 * next to the per-phone discussion memory. Never commit that folder.
 */

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { isIntegrationProvider, type IntegrationProvider } from "./integrations";

export interface PendingIntegration {
  provider: IntegrationProvider;
  requestedAt: string;
}

/** A connect link is short-lived; an older marker is stale. */
export const PENDING_TTL_MS = 30 * 60_000;

export function integrationsDataDir(baseDir = process.cwd()): string {
  return join(baseDir, "data", "integrations");
}

export function pendingFileFor(phone: string, baseDir = process.cwd()): string {
  const digits = phone.replace(/\D/g, "") || "unknown";
  return join(integrationsDataDir(baseDir), `${digits}.json`);
}

/** Remembers the provider whose connect link was just sent to this phone. */
export async function savePendingIntegration(
  phone: string,
  provider: IntegrationProvider,
  baseDir = process.cwd(),
): Promise<void> {
  await mkdir(integrationsDataDir(baseDir), { recursive: true });
  const payload: PendingIntegration = { provider, requestedAt: new Date().toISOString() };
  await writeFile(pendingFileFor(phone, baseDir), JSON.stringify(payload), "utf8");
}

/** Fresh pending provider for this phone, or null (missing/stale/corrupt). */
export async function loadPendingIntegration(
  phone: string,
  baseDir = process.cwd(),
  now = Date.now(),
): Promise<PendingIntegration | null> {
  let raw: string;
  try {
    raw = await readFile(pendingFileFor(phone, baseDir), "utf8");
  } catch {
    return null;
  }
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

/** Drops the marker (after success, or when the user starts another link). */
export async function clearPendingIntegration(
  phone: string,
  baseDir = process.cwd(),
): Promise<void> {
  await rm(pendingFileFor(phone, baseDir), { force: true });
}
