/**
 * Publishes user pages and private dashboards to the Cloudflare pages
 * worker (cloudflare/pages-worker). The worker stores them in KV and serves
 * them at SAHBI_PAGES_BASE_URL/<slug>; the bot never pastes code in chat.
 *
 * Slugs are unguessable hex ids. A dashboard slug is deterministic per user
 * (HMAC-like sha256 with the server secret) so the same private link always
 * shows the latest regenerated dashboard.
 *
 * Two hostnames share the same KV:
 *   agent.sahbi.tn -> public projects and generated sites
 *   my.sahbi.tn    -> private dashboards (and overflow if agent. is busy)
 * Every publish retries once on the other hostname when the first fails.
 */

import { createHmac, randomBytes } from "node:crypto";

import { SERVER_ENV } from "@/lib/contracts/env";
import { getServerEnv } from "@/lib/env/server";

export type PublishedKind = "page" | "dashboard";

export interface PublishInput {
  html: string;
  kind: PublishedKind;
  /** Explicit slug (dashboard); random when omitted (project pages). */
  slug?: string;
  /**
   * CONNECT code of the owner account. When present, the slug is derived
   * from it (HMAC): tied to the account but never the secret itself.
   */
  accountCode?: string;
  /** Optional lifetime in seconds (connect pages use 15 minutes). */
  ttlSeconds?: number;
  baseUrl?: string;
  fallbackBaseUrl?: string;
  secret?: string;
  fetchImpl?: typeof fetch;
}

export interface PublishResult {
  slug: string;
  url: string;
  kind: PublishedKind;
  /** Host base that actually stored it (my. or agent.). */
  baseUrl: string;
}

const DEFAULT_BASE_URL = "https://sahbi.tn/cloud";

function cleanBaseUrl(value: string): string {
  return value.replace(/\/+$/, "");
}

/** Public projects/sites hostname. */
export function publicPagesBaseUrl(): string {
  return cleanBaseUrl(
    getServerEnv()[SERVER_ENV.sahbiPagesBaseUrl] ?? DEFAULT_BASE_URL,
  );
}

/** Private dashboards hostname (falls back to the public one). */
export function myPagesBaseUrl(): string {
  const env = getServerEnv();
  return cleanBaseUrl(
    env[SERVER_ENV.sahbiMyBaseUrl] ?? env[SERVER_ENV.sahbiPagesBaseUrl] ?? DEFAULT_BASE_URL,
  );
}

function resolveConfig(overrides: { baseUrl?: string; secret?: string }): {
  baseUrl: string;
  secret: string;
} {
  const env =
    overrides.baseUrl !== undefined && overrides.secret !== undefined
      ? null
      : getServerEnv();
  return {
    baseUrl: cleanBaseUrl(
      overrides.baseUrl ?? env?.[SERVER_ENV.sahbiPagesBaseUrl] ?? DEFAULT_BASE_URL,
    ),
    secret: overrides.secret ?? env?.[SERVER_ENV.sahbiPagesAdminSecret] ?? "",
  };
}

export function pageUrl(slug: string, baseUrl?: string): string {
  return `${cleanBaseUrl(baseUrl ?? publicPagesBaseUrl())}/${slug}`;
}

/**
 * Deterministic, non-reversible identifier derived from an account's CONNECT
 * code. Same shape as the code (long hex) and tied to that account, but a
 * leaked URL can never be turned back into the session secret.
 */
export function accountPageSlug(
  accountCode: string,
  scope: "page" | "dashboard" = "page",
  secret?: string,
): string {
  const key = secret ?? getServerEnv()[SERVER_ENV.sahbiPagesAdminSecret] ?? "";
  return createHmac("sha256", key)
    .update(`${scope}:${accountCode.trim().toLowerCase()}`)
    .digest("hex");
}

/**
 * Stable, unguessable dashboard slug for one account (same link every time).
 * Uses its own HMAC scope so a public page link never reveals the dashboard
 * link's prefix.
 */
export function dashboardSlug(accountCode: string, secret?: string): string {
  return accountPageSlug(accountCode, "dashboard", secret).slice(0, 48);
}

async function postPublish(input: {
  baseUrl: string;
  secret: string;
  body: unknown;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const response = await (input.fetchImpl ?? fetch)(`${input.baseUrl}/_publish`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-pages-secret": input.secret },
    body: JSON.stringify(input.body),
  });
  if (!response.ok) throw new Error(`Publish failed (${response.status}).`);
}

/**
 * Publishes on the primary host, then once on the fallback host if the first
 * attempt failed (rate limit, deploy in progress, network). Returns the host
 * that actually stored the item.
 */
async function publishWithFallback(input: {
  baseUrl: string;
  fallbackBaseUrl?: string;
  secret: string;
  body: unknown;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  try {
    await postPublish(input);
    return input.baseUrl;
  } catch (error) {
    const fallback = input.fallbackBaseUrl ? cleanBaseUrl(input.fallbackBaseUrl) : "";
    if (!fallback || fallback === input.baseUrl) throw error;
    await postPublish({ ...input, baseUrl: fallback });
    return fallback;
  }
}

/** Short-lived redirect on OUR domain hiding a third-party connect URL. */
export async function publishRedirect(input: {
  targetUrl: string;
  baseUrl?: string;
  fallbackBaseUrl?: string;
  secret?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ slug: string; url: string }> {
  const { baseUrl, secret } = resolveConfig(input);
  if (!secret) throw new Error("SAHBI_PAGES_ADMIN_SECRET is not configured.");
  const slug = randomBytes(16).toString("hex");
  const used = await publishWithFallback({
    baseUrl,
    fallbackBaseUrl: input.fallbackBaseUrl,
    secret,
    body: { slug, redirect: input.targetUrl },
    fetchImpl: input.fetchImpl,
  });
  return { slug, url: `${used}/${slug}` };
}

/**
 * Deletes published pages from the worker's KV (used when an account is
 * erased, so no private page survives the deletion).
 */
export async function deletePublishedPages(
  slugs: string[],
  input: { baseUrl?: string; secret?: string; fetchImpl?: typeof fetch } = {},
): Promise<number> {
  const valid = slugs.filter((slug) => /^[a-f0-9]{16,64}$/.test(slug));
  if (valid.length === 0) return 0;
  const { baseUrl, secret } = resolveConfig(input);
  if (!secret) throw new Error("SAHBI_PAGES_ADMIN_SECRET is not configured.");
  const response = await (input.fetchImpl ?? fetch)(`${baseUrl}/_delete`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-pages-secret": secret },
    body: JSON.stringify({ slugs: valid }),
  });
  if (!response.ok) throw new Error(`Page deletion failed (${response.status}).`);
  return valid.length;
}

/** Stores one HTML page in the worker's KV and returns its public URL. */
export async function publishPage(input: PublishInput): Promise<PublishResult> {
  const { baseUrl, secret } = resolveConfig(input);
  if (!secret) throw new Error("SAHBI_PAGES_ADMIN_SECRET is not configured.");
  // Account-tied and still unique per page: account fingerprint + nonce.
  const slug =
    input.slug ??
    (input.accountCode
      ? `${accountPageSlug(input.accountCode, "page", secret).slice(0, 40)}${randomBytes(4).toString("hex")}`
      : randomBytes(16).toString("hex"));
  if (!/^[a-f0-9]{16,64}$/.test(slug)) throw new Error("Invalid page slug.");

  const used = await publishWithFallback({
    baseUrl,
    fallbackBaseUrl: input.fallbackBaseUrl,
    secret,
    body: {
      slug,
      html: input.html,
      kind: input.kind,
      ...(input.ttlSeconds ? { ttl_seconds: input.ttlSeconds } : {}),
    },
    fetchImpl: input.fetchImpl,
  });
  return { slug, url: `${used}/${slug}`, kind: input.kind, baseUrl: used };
}
