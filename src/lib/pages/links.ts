/**
 * Guards the outgoing page links.
 *
 * Two page families are official and share the same KV worker:
 *   my.sahbi.tn/cloud/<user_tag>/<page_id>   user pages, private dashboards
 *   agent.sahbi.tn/cloud/<flow_tag>/<page_id> platform flows (connect, forms)
 * The legacy single-segment shape `<host>/cloud/<page_id>` is still served by
 * the worker and stays valid, so links already published keep working.
 *
 * Published pages live in the worker's KV and can legitimately disappear
 * (short-lived connect links, erased account, changed deployment). The model
 * can also invent a plausible host (`sahbi-pages.pages.dev` was really sent).
 * Sending a dead or invented link is worse than saying it is gone, so:
 *   - invented/lookalike hosts and malformed `sahbi.tn/cloud/...` paths are
 *     replaced deterministically, without any network call;
 *   - every official page link is checked once (HEAD) right before delivery:
 *       2xx/3xx        -> kept,
 *       404/410        -> replaced by an honest placeholder,
 *       5xx/network    -> one retry, then kept (never hide a link on doubt).
 */

/** Hosts that can serve a page from the KV worker. */
const PAGE_HOSTS = new Set(["sahbi.tn", "www.sahbi.tn", "my.sahbi.tn", "agent.sahbi.tn"]);

/** Hosts of ours that are not page hosts but are legitimate links. */
const KEEP_HOSTS = new Set(["sahbi-tn.vercel.app"]);

/** Page id minted server-side (hex, see `publisher.ts`). */
const PAGE_ID = /^[a-f0-9]{16,64}$/i;

/** Short scope tag between `/cloud/` and the page id (`s`, `g`, `r`, `b`...). */
const PAGE_TAG = /^[a-z0-9][a-z0-9_-]{0,31}$/i;

/** ASCII URL candidate: never swallows Arabic text or markdown punctuation. */
const URL_CANDIDATE = /https?:\/\/[A-Za-z0-9\-._~:/?#@!$&*+;=%]+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

export const BROKEN_LINK_PLACEHOLDER = "(الرابط القديم ما بقاش متاح)";

type LinkKind = "page" | "foreign" | "keep";

function pathParts(pathname: string): string[] {
  return pathname.split("/").filter((part) => part.length > 0);
}

/** True for an official `<page_host>/cloud/…` URL (tagged or legacy). */
export function isPageUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (!PAGE_HOSTS.has(url.hostname.toLowerCase())) return false;
  const parts = pathParts(url.pathname);
  if (parts[0] !== "cloud") return false;
  // Legacy shape: /cloud/<page_id>
  if (parts.length === 2) return PAGE_ID.test(parts[1]!);
  // Tagged shape: /cloud/<tag>/<page_id>
  if (parts.length === 3) return PAGE_TAG.test(parts[1]!) && PAGE_ID.test(parts[2]!);
  return false;
}

/**
 * Classifies one candidate URL:
 *   page    -> official, reachability may be checked,
 *   foreign -> invented/lookalike or malformed page URL, must be replaced,
 *   keep    -> anything else (marketing pages, third-party links, ours).
 */
export function classifyLink(raw: string): LinkKind {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "keep";
  }
  const host = url.hostname.toLowerCase();
  if (KEEP_HOSTS.has(host)) return "keep";
  if (isPageUrl(raw)) return "page";

  if (PAGE_HOSTS.has(host)) {
    const cloud = url.pathname === "/cloud" || url.pathname.startsWith("/cloud/");
    if (cloud) return "foreign"; // /cloud without a valid page id
    // Public marketing site keeps normal paths; my./agent. only serve pages,
    // so a bare host there is a dead 522 waiting to happen.
    if (host === "my.sahbi.tn" || host === "agent.sahbi.tn") return "foreign";
    return "keep";
  }

  // Brand lookalike invented by the model: "sahbi-pages.pages.dev" and co.
  if (host.includes("sahbi")) return "foreign";
  return "keep";
}

function cleanedCandidate(raw: string): string {
  return raw.replace(TRAILING_PUNCTUATION, "");
}

/** Unique cloud links in a text, in order of appearance. */
export function findCloudLinks(text: string): string[] {
  const links: string[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(URL_CANDIDATE)) {
    const link = cleanedCandidate(match[0]);
    if (seen.has(link)) continue;
    if (classifyLink(link) !== "page") continue;
    seen.add(link);
    links.push(link);
  }
  return links;
}

export interface ForeignLinkCheck {
  /** Text with invented/lookalike page links replaced. */
  text: string;
  /** The links that were replaced (unique, in order). */
  replaced: string[];
}

/**
 * Replaces links that can never be ours (invented hosts, malformed page
 * paths) without any network call: a wrong URL is wrong whatever the network
 * says. Third-party links and the public site are left untouched.
 */
export function replaceForeignPageLinks(text: string): ForeignLinkCheck {
  const replaced: string[] = [];
  const seen = new Set<string>();
  let next = text;
  for (const match of text.matchAll(URL_CANDIDATE)) {
    const link = cleanedCandidate(match[0]);
    if (seen.has(link)) continue;
    seen.add(link);
    if (classifyLink(link) !== "foreign") continue;
    replaced.push(link);
    next = next.split(link).join(BROKEN_LINK_PLACEHOLDER);
  }
  return { text: next, replaced };
}

type Probe = { status: number } | { error: true };

async function probe(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<Probe> {
  try {
    const response = await fetchImpl(url, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { status: response.status };
  } catch {
    return { error: true };
  }
}

/** 404/410 is proof; 2xx/3xx is life; everything else is doubt. */
function verdict(result: Probe): "dead" | "alive" | "doubt" {
  if ("error" in result) return "doubt";
  const status = result.status;
  if (status === 404 || status === 410) return "dead";
  if (status >= 200 && status < 400) return "alive";
  if (status === 405 || status === 501) return "alive"; // HEAD unsupported
  if (status < 500) return "alive"; // 401/403/429: rate limit or private, not gone
  return "doubt"; // 5xx
}

export async function isReachable(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<boolean> {
  const first = verdict(await probe(url, fetchImpl, timeoutMs));
  if (first === "dead") return false;
  if (first === "alive") return true;
  // Server error or network: one retry, then never hide a link on doubt.
  const second = verdict(await probe(url, fetchImpl, timeoutMs));
  return second !== "dead";
}

export interface CloudLinkCheck {
  /** Text with definitively dead links replaced. */
  text: string;
  /** The dead links that were replaced. */
  broken: string[];
}

export async function replaceBrokenCloudLinks(
  text: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number; exempt?: readonly string[] } = {},
): Promise<CloudLinkCheck> {
  // A page written seconds ago may not be visible yet (KV is eventually
  // consistent): never HEAD-check a link produced by this very turn.
  const exempt = new Set(options.exempt ?? []);
  const links = findCloudLinks(text).filter((link) => !exempt.has(link));
  if (links.length === 0) return { text, broken: [] };

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 3_000;
  const results = await Promise.all(
    links.map(async (link) => ({
      link,
      ok: await isReachable(link, fetchImpl, timeoutMs),
    })),
  );

  const broken = results.filter((result) => !result.ok).map((result) => result.link);
  if (broken.length === 0) return { text, broken };

  let next = text;
  for (const link of broken) {
    next = next.split(link).join(BROKEN_LINK_PLACEHOLDER);
  }
  return { text: next, broken };
}

export interface OutgoingLinkCheck extends CloudLinkCheck {
  /** Invented/lookalike links removed before any network check. */
  replaced: string[];
}

/**
 * Single gate for every outgoing text: drop invented page links, then verify
 * the official ones. Both lists are reported so the caller can add one honest
 * "ask me again" line when something was removed.
 */
export async function sanitizeOutgoingLinks(
  text: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number; exempt?: readonly string[] } = {},
): Promise<OutgoingLinkCheck> {
  const foreign = replaceForeignPageLinks(text);
  const checked = await replaceBrokenCloudLinks(foreign.text, options);
  return { text: checked.text, broken: checked.broken, replaced: foreign.replaced };
}
