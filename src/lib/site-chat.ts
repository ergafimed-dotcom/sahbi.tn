/**
 * Contract for the public site chat (/api/chat) and the email activation that
 * lifts its trial limit (/api/email/start, /api/email/verify).
 *
 * The static site (sahbi.tn) cannot host API routes, so the "Essayer ici"
 * window posts here cross-origin. The payload stays tiny and bounded: the
 * server owns the model, the keys and the prompt; the browser only sends text,
 * a short history, an anonymous visitor id and an optional invitation code.
 *
 * Gate rule: no bot answer without a verified account. The browser sends the
 * session code returned by /api/email/verify; the server checks the account
 * (exists, still has credits) before calling the model. Anything else gets
 * `gate: "verify"` and zero model calls.
 */

import { z } from "zod";

export const SITE_CHAT_MESSAGE_MAX = 2000;
export const SITE_CHAT_HISTORY_MAX = 8;
export const SITE_CHAT_HISTORY_TEXT_MAX = 1200;
export const SITE_CHAT_VISITOR_MIN = 8;
export const SITE_CHAT_VISITOR_MAX = 80;

/**
 * One code per job, never mixed:
 *   SAHBI-XXXXXX            -> father code: WhatsApp chat activation AND
 *                              invitation (accounts.referral_code, invite tree)
 *   WA.ME-REF-XXXXXX        -> short conversion ref (account_codes.short_code,
 *                              6 chars): turns into a wa.me link, never
 *                              activates a conversation nor opens a session
 *   6 digits by email       -> email verification (separate table, separate flow)
 */

/** Father code (activation + invitation): always `SAHBI-` + 6 alphanumerics. */
export const UNIFIED_CODE_PREFIX = "SAHBI-";
export const UNIFIED_CODE_BODY_LENGTH = 6;
const UNIFIED_CODE_RE = /SAHBI[-_\s]?([A-Z0-9]{6})(?![A-Z0-9])/;

/**
 * Conversion ref: `WA.ME-REF-` + the 6-character short_code. 8 characters are
 * still accepted on input because links shared during the 0036 swap carried
 * them (the database maps them back through referral_code_aliases).
 */
export const REFERRAL_CODE_PREFIX = "WA.ME-REF-";
export const REFERRAL_CODE_BODY_LENGTH = 6;
const REFERRAL_CODE_RE = /WA[.\-_\s]?ME[.\-_\s]?REF[-._\s]?([A-Z0-9]{6,8})(?![A-Z0-9])/;

/** Anonymous visitor id: a UUID (or any 8..80 char token) from localStorage. */
export const visitorIdSchema = z
  .string()
  .trim()
  .min(SITE_CHAT_VISITOR_MIN)
  .max(SITE_CHAT_VISITOR_MAX)
  .regex(/^[a-zA-Z0-9:_-]+$/);

export const siteChatSchema = z.object({
  message: z.string().trim().min(1).max(SITE_CHAT_MESSAGE_MAX),
  /** Optional unified invitation/account code, used for context only. */
  code: z.string().trim().max(60).optional(),
  /** Verified account session (CONNECT:…): the only key that unlocks an answer. */
  sessionCode: z.string().trim().min(8).max(120).optional(),
  /** Anonymous id that carries the visitor across the email activation. */
  visitorId: visitorIdSchema.optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "model"]),
        text: z.string().trim().min(1).max(SITE_CHAT_HISTORY_TEXT_MAX),
      }),
    )
    .max(SITE_CHAT_HISTORY_MAX)
    .optional(),
});

export type SiteChatInput = z.infer<typeof siteChatSchema>;

export const emailCodeSchema = z.string().trim().regex(/^\d{6}$/);

export const emailStartSchema = z.object({
  email: z.string().trim().min(5).max(200),
  lang: z.enum(["fr", "ar"]).optional(),
});

export const emailVerifySchema = z.object({
  email: z.string().trim().min(5).max(200),
  code: emailCodeSchema,
  /** When present, the visitor's trial limit is lifted right away. */
  visitorId: visitorIdSchema.optional(),
  lang: z.enum(["fr", "ar"]).optional(),
});

export type EmailVerifyInput = z.infer<typeof emailVerifySchema>;

/** Shape returned by /api/email/verify, consumed by the site. */
export interface EmailActivationResult {
  sessionCode: string;
  shortCode: string | null;
  referralCode: string;
  credits: number;
  plan: string;
  email: string;
  /** True when this activation created the account. */
  created: boolean;
  /** Nothing left to answer with: the UI offers recharge/upgrade. */
  exhausted?: boolean;
}

/**
 * Canonical user-facing form: `SAHBI-XXXXXX` (uppercase, one prefix, never
 * doubled). Accepts any case, missing dash or a repeated `SAHBI` prefix.
 * Returns null for anything that is not a 6-character code body (for instance
 * a `CONNECT:` session code).
 */
export function formatUnifiedCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const raw = String(input).trim();
  if (!raw || raw.includes(":")) return null;
  let compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  while (compact.startsWith("SAHBI")) compact = compact.slice(5);
  if (compact.length !== UNIFIED_CODE_BODY_LENGTH || !/^[A-Z0-9]{6}$/.test(compact)) {
    return null;
  }
  return `${UNIFIED_CODE_PREFIX}${compact}`;
}

/** Pulls a SAHBI-XXXXXX code out of any text (bare code or a sentence). */
export function extractSiteCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const match = String(input).toUpperCase().match(UNIFIED_CODE_RE);
  return match ? `${UNIFIED_CODE_PREFIX}${match[1]}` : null;
}

/**
 * Canonical conversion form: `WA.ME-REF-XXXXXX` (the 6-character short_code).
 * A legacy 8-character body is kept as is: the database maps it back to its
 * SAHBI father through referral_code_aliases. A SAHBI code is never converted
 * into this family.
 */
export function formatReferralCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const raw = String(input).trim();
  if (!raw || raw.includes(":")) return null;
  let compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  while (compact.startsWith("WAMEREF")) compact = compact.slice(7);
  if (compact.length !== 6 && compact.length !== 8) return null;
  if (!/^[A-Z0-9]+$/.test(compact)) return null;
  return `${REFERRAL_CODE_PREFIX}${compact}`;
}

/** Pulls a WA.ME-REF conversion code (6 or 8 body chars) out of any text. */
export function extractReferralCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const match = String(input).toUpperCase().match(REFERRAL_CODE_RE);
  return match ? `${REFERRAL_CODE_PREFIX}${match[1]}` : null;
}

/** What the "J'ai une invitation" field really contains. */
export type InvitationInput =
  | { kind: "code"; code: string }
  | { kind: "phone" }
  | { kind: "invalid" };

const PHONE_LIKE = /^\+?[\d\s().-]+$/;

/**
 * Reads the invitation field instead of a vague "invalid": a SAHBI-XXXXXX
 * (or WA.ME-REF) code is accepted and normalized, a phone number is named as
 * such (the field is for a code, not a number), anything else is invalid.
 */
export function parseInvitationInput(raw: string | null | undefined): InvitationInput {
  const value = (raw ?? "").trim();
  if (!value) return { kind: "invalid" };
  const unified = extractSiteCode(value);
  if (unified) return { kind: "code", code: unified };
  const conversion = extractReferralCode(value);
  if (conversion) return { kind: "code", code: conversion };
  const digits = value.replace(/\D/g, "");
  if (PHONE_LIKE.test(value) && digits.length >= 8) return { kind: "phone" };
  // Bare 6-character body, same tolerance as formatUnifiedCode.
  const compact = value.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (/^[A-Z0-9]{6}$/.test(compact)) {
    return { kind: "code", code: `${UNIFIED_CODE_PREFIX}${compact}` };
  }
  return { kind: "invalid" };
}

/** State of a person coming back with an email/number already known. */
export interface ReentryState {
  existing: boolean;
  credits: number | null;
  plan: string | null;
  /** Nothing left to answer with: show the balance and recharge/upgrade. */
  exhausted: boolean;
}

/**
 * One decision for every re-entry: an existing account is restored, never
 * treated as new, and an empty balance is flagged immediately (the UI then
 * shows the consumed state and the recharge/upgrade path).
 */
export function reentryState(
  account: { credits?: number | null; plan?: string | null } | null | undefined,
): ReentryState {
  if (!account) return { existing: false, credits: null, plan: null, exhausted: false };
  const credits = typeof account.credits === "number" ? account.credits : 0;
  return {
    existing: true,
    credits,
    plan: account.plan ?? "free",
    exhausted: credits <= 0,
  };
}

/**
 * WhatsApp chat activation code the person sees: SAHBI-XXXXXX, the account's
 * father code (it is also the invitation code that hosts the 4 children).
 */
export function activationCode(result: { referralCode?: string | null }): string | null {
  return formatUnifiedCode(result.referralCode);
}

/** Short conversion ref (wa.me / QR): WA.ME-REF-XXXXXX, from short_code. */
export function referralCode(result: { shortCode?: string | null }): string | null {
  return formatReferralCode(result.shortCode);
}

/**
 * Preamble handed to the model before any code: it explains that SAHBI-XXXXXX
 * activates the conversation with Sahbi (it is not a request), and asks for a
 * warm Tunisian welcome instead of a question about the code.
 */
export function chatCodePreamble(code: string | null | undefined): string {
  const shown = formatUnifiedCode(code);
  const codeText = shown ? ` (${shown})` : "";
  return [
    "[سياق للبوت] هذا المستخدم فعّل حسابه على موقع sahbi.tn وأصبح بإمكانه يحكي معاك هنا.",
    `الكود${codeText} هو رمز تفعيل المحادثة معاك على واتساب، موش سؤال ولا طلب: إذا كتبو المستخدم، افهم أنه يحب يربط محادثتو بحسابو، وما تتساءلش «شنوة نعمل بالكود».`,
    "رحّب بيه ترحيب تونسي دافي ولطيف، كون متفهّم ومساعد، عرّف بروحك بجملة قصيرة، واسألو كيفاش تنجم تعاونه. جاوب بالدارجة التونسية.",
  ].join("\n");
}
