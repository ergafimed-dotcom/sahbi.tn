/**
 * Informational announcement (Promo): pure rules shared by the bot and tests.
 *
 * The announcement is appended by the webhook at the END of a real reply,
 * inside parentheses, at most once every 24 hours per user. It is never sent
 * alone. Each announcement is valid for at most 7 days: the runtime also
 * clamps `until` to `startedAt + 7 days` so a direct database edit can never
 * keep an old announcement alive forever.
 */

export const PROMO_MAX_CHARS = 500;
export const PROMO_DETAIL_MAX_CHARS = 1000;
export const PROMO_MAX_DAYS = 7;
export const PROMO_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const PROMO_INFO_HINT = "لطلب أكثر معلومات أجب بكتابة رقم: 1";
export const PROMO_ADMIN_EMAIL = "ai@sahbi.tn";
export const PROMO_LAST_SHOWN_PREF_KEY = "internal:promo_last_shown";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface PromoFields {
  text?: string | null;
  detail?: string | null;
  startedAt?: string | null;
  until?: string | null;
}

export interface ActivePromo {
  text: string;
  detail: string | null;
  startedAt: string;
  until: string;
}

function parseTimestamp(value: string | null | undefined): number | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

/** Maps the bot_config copy fields to the pure promo fields. */
export function promoFieldsFromCopy(copy: {
  promo?: string;
  promoDetail?: string;
  promoStartedAt?: string;
  promoUntil?: string;
}): PromoFields {
  return {
    text: copy.promo ?? "",
    detail: copy.promoDetail ?? "",
    startedAt: copy.promoStartedAt ?? "",
    until: copy.promoUntil ?? "",
  };
}

/**
 * The currently valid announcement, or null when empty, not started yet,
 * expired, or missing its validity window.
 */
export function activePromo(fields: PromoFields, now: Date = new Date()): ActivePromo | null {
  const text = typeof fields.text === "string" ? fields.text.trim() : "";
  if (text.length === 0) return null;
  const startedMs = parseTimestamp(fields.startedAt);
  const untilMs = parseTimestamp(fields.until);
  if (startedMs === null || untilMs === null) return null;
  const effectiveEnd = Math.min(untilMs, startedMs + PROMO_MAX_DAYS * DAY_MS);
  const nowMs = now.getTime();
  if (nowMs < startedMs || nowMs >= effectiveEnd) return null;
  const detail = typeof fields.detail === "string" ? fields.detail.trim() : "";
  return {
    text,
    detail: detail.length > 0 ? detail : null,
    startedAt: new Date(startedMs).toISOString(),
    until: new Date(effectiveEnd).toISOString(),
  };
}

/** The exact footer appended at the end of a reply. */
export function promoFooter(promo: ActivePromo): string {
  return `(${promo.text} — ${PROMO_INFO_HINT})`;
}

/** True when the whole message is the "1" sent after the announcement. */
export function isPromoInfoRequest(text: string): boolean {
  return /^\s*(?:1|١)\s*[.!،,؟?]*\s*$/.test(text);
}

/** Deterministic reply to "1": the announcement, its detail, and the admin email. */
export function promoInfoReply(promo: ActivePromo): string {
  const lines = ["هذا إعلام من إدارة Sahbi:", "", promo.text];
  if (promo.detail) lines.push("", promo.detail);
  lines.push("", `لأي استفسار أو أكثر معلومات، تنجم تراسل الإدارة على ${PROMO_ADMIN_EMAIL}.`);
  return lines.join("\n");
}

/**
 * Whether this user may receive the announcement again. The stored value is
 * the ISO timestamp of the last time a reply included it.
 */
export function shouldShowPromo(lastShown: string | null | undefined, now: number = Date.now()): boolean {
  if (typeof lastShown !== "string" || lastShown.trim().length === 0) return true;
  const at = Date.parse(lastShown);
  if (!Number.isFinite(at)) return true;
  if (at > now) return true;
  return now - at >= PROMO_COOLDOWN_MS;
}
