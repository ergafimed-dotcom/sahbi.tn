/**
 * Time budgets of the WhatsApp webhook route (maxDuration = 60 s).
 *
 * Generation, publishing, link verification and sending all happen in the
 * SAME request. A generation that consumes the whole ceiling is what killed
 * the page/dashboard path ("Task timed out after 60 seconds"), so generation
 * gets a hard cap well below the ceiling and the rest is reserved for the
 * bounded publish path (src/lib/pages/publisher.ts).
 */

/** Next.js route ceiling (export const maxDuration in the route). */
export const WHATSAPP_ROUTE_MAX_MS = 60_000;

/**
 * Hard cap for one page/dashboard HTML generation (and page edits). The
 * text router splits it per key (half each), so one hanging key cannot take
 * the whole budget.
 */
export const PAGE_GENERATION_TIMEOUT_MS = 25_000;

/**
 * Part of the route kept for publishing + verifying + sending after the
 * generation: two publish attempts (primary host, then fallback), three
 * verification reads with their waits, and the message send.
 */
export const PAGE_PUBLISH_RESERVE_MS = 30_000;
