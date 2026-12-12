/**
 * Guards the outgoing cloud links.
 *
 * Published pages live in the Cloudflare worker's KV and can legitimately
 * disappear (short-lived connect links, erased account, changed deployment).
 * The model may also repeat an old link from the conversation. Sending a
 * dead `…sahbi.tn/cloud/<id>` link is worse than saying it is gone, so every
 * outgoing cloud link is checked once (HEAD) right before delivery:
 *   - 404            -> replaced by an honest placeholder,
 *   - 200/3xx/other  -> kept,
 *   - network doubt  -> kept (never hide a link on a transient failure).
 */

const CLOUD_LINK = /https:\/\/(?:[a-z0-9-]+\.)?sahbi\.tn\/cloud\/[a-f0-9]+/gi;

export const BROKEN_LINK_PLACEHOLDER = "(الرابط القديم ما بقاش متاح)";

/** Unique cloud links in a text, in order of appearance. */
export function findCloudLinks(text: string): string[] {
  const links: string[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(CLOUD_LINK)) {
    const link = match[0];
    if (seen.has(link)) continue;
    seen.add(link);
    links.push(link);
  }
  return links;
}

async function isReachable(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<boolean> {
  try {
    const response = await fetchImpl(url, {
      method: "HEAD",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.status !== 404;
  } catch {
    // Network doubt is not proof of a broken page.
    return true;
  }
}

export interface CloudLinkCheck {
  /** Text with definitively dead links replaced. */
  text: string;
  /** The dead links that were replaced. */
  broken: string[];
}

export async function replaceBrokenCloudLinks(
  text: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<CloudLinkCheck> {
  const links = findCloudLinks(text);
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
