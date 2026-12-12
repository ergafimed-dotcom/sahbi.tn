/** URL safety checks for links that come from model output. */

/** Only a public https URL may be fetched (blocks SSRF to the local host). */
export function isPublicHttpsUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
      return false;
    }
    if (host.startsWith("[") || host.includes(":")) return false; // IPv6 literal
    if (/^(0|10|127)\./.test(host)) return false;
    if (/^169\.254\./.test(host)) return false;
    if (/^192\.168\./.test(host)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
    return /^[a-z0-9.-]+$/.test(host);
  } catch {
    return false;
  }
}
