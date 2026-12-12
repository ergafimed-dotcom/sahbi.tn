/**
 * Lightweight in-memory sliding-window rate limiter.
 *
 * Per process only: on a multi-instance deployment each instance keeps its own
 * window. That is enough to blunt code guessing and key abuse; a shared store
 * (Redis/Supabase) can replace it behind the same interface later.
 */

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
  /** Injectable clock for tests. */
  now?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Milliseconds until the oldest hit leaves the window (0 when allowed). */
  retryAfterMs: number;
  resetAt: number;
}

const buckets = new Map<string, number[]>();
const SWEEP_INTERVAL_MS = 60_000;
const MAX_BUCKETS = 10_000;
let lastSweep = 0;

function sweep(now: number, windowMs: number): void {
  if (now - lastSweep < SWEEP_INTERVAL_MS && buckets.size < MAX_BUCKETS) return;
  lastSweep = now;
  for (const [key, hits] of buckets) {
    const fresh = hits.filter((at) => at > now - windowMs);
    if (fresh.length === 0) buckets.delete(key);
    else buckets.set(key, fresh);
  }
}

export function rateLimit(key: string, options: RateLimitOptions): RateLimitResult {
  const now = options.now ?? Date.now();
  const windowStart = now - options.windowMs;
  sweep(now, options.windowMs);

  const hits = (buckets.get(key) ?? []).filter((at) => at > windowStart);
  const resetAt = (hits[0] ?? now) + options.windowMs;

  if (hits.length >= options.limit) {
    buckets.set(key, hits);
    return {
      allowed: false,
      limit: options.limit,
      remaining: 0,
      retryAfterMs: Math.max(1, resetAt - now),
      resetAt,
    };
  }

  hits.push(now);
  buckets.set(key, hits);
  return {
    allowed: true,
    limit: options.limit,
    remaining: options.limit - hits.length,
    retryAfterMs: 0,
    resetAt,
  };
}

/**
 * Client IP from proxy headers, most-trusted first. Behind the Cloudflare
 * tunnel, cf-connecting-ip is set by the edge and cannot be spoofed by the
 * client, so it wins over the client-suppliable x-forwarded-for chain.
 */
export function clientKey(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}

export function rateLimitResponse(
  result: RateLimitResult,
  message = "Trop de requêtes. Réessaie dans un instant.",
): Response {
  return Response.json(
    { error: message },
    {
      status: 429,
      headers: {
        "retry-after": String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))),
        "x-ratelimit-limit": String(result.limit),
        "x-ratelimit-remaining": "0",
        "cache-control": "no-store",
      },
    },
  );
}

/** Test helper only. */
export function resetRateLimiterForTests(): void {
  buckets.clear();
  lastSweep = 0;
}
