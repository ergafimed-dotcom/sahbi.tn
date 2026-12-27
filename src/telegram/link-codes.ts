/**
 * One-time linking codes: move the same Sahbi account to Telegram without
 * asking for (or copying) the phone number there.
 *
 * The code is generated from a channel that already knows the account (the
 * WhatsApp chat) and consumed by the bot through a deep link:
 *   https://t.me/<bot>?start=link_<CODE>
 * or `/link <CODE>`.
 *
 * Rows live in `telegram_link_codes` (migration 0045): short-lived, single-use
 * and service-role only.
 */

import { randomInt } from "node:crypto";

import { SHORT_CODE_ALPHABET } from "@/lib/contracts/account";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const TELEGRAM_LINK_CODE_LENGTH = 8;
export const TELEGRAM_LINK_CODE_TTL_MINUTES = 15;
export const TELEGRAM_LINK_CODE_TTL_MS = TELEGRAM_LINK_CODE_TTL_MINUTES * 60 * 1000;
export const TELEGRAM_LINK_START_PREFIX = "link_";

export type TelegramLinkCodeConsumeResult =
  | { ok: true; userId: string }
  | { ok: false; reason: "invalid" | "expired" | "used" };

export interface TelegramLinkCodeStore {
  issue(
    userId: string,
    now?: Date,
  ): Promise<{ code: string; expiresAt: string }>;
  consume(code: string, now?: Date): Promise<TelegramLinkCodeConsumeResult>;
}

/** Draws an unambiguous code from the shared short-code alphabet. */
export function generateTelegramLinkCode(
  pick: (maxExclusive: number) => number = randomInt,
): string {
  let code = "";
  for (let index = 0; index < TELEGRAM_LINK_CODE_LENGTH; index += 1) {
    code += SHORT_CODE_ALPHABET[pick(SHORT_CODE_ALPHABET.length)];
  }
  return code;
}

/** Uppercases and strips display separators / the `link_` payload prefix. */
export function normalizeTelegramLinkCode(input: string): string {
  return input
    .trim()
    .toUpperCase()
    .replace(/^LINK[_\-\s:]+/, "")
    .replace(/[^A-Z0-9]/g, "");
}

export function isTelegramLinkCode(input: string): boolean {
  const code = normalizeTelegramLinkCode(input);
  if (code.length !== TELEGRAM_LINK_CODE_LENGTH) return false;
  return [...code].every((char) => SHORT_CODE_ALPHABET.includes(char));
}

/**
 * Extracts a linking code from Telegram bot commands:
 *   /start link_ABCD2345
 *   /start ABCD2345
 *   /link ABCD2345
 * Returns null for any other message.
 */
export function parseTelegramLinkCommand(text: string): string | null {
  const trimmed = text.trim();
  const start = /^\/start(?:@\w+)?\s+(\S+)$/i.exec(trimmed);
  if (start?.[1]) {
    const raw = start[1];
    const code = normalizeTelegramLinkCode(raw);
    if (/^link[_\-\s:]/i.test(raw) || isTelegramLinkCode(raw)) {
      return isTelegramLinkCode(code) ? code : null;
    }
    return null;
  }
  const link = /^\/link(?:@\w+)?\s+(\S+)$/i.exec(trimmed);
  if (link?.[1]) {
    const code = normalizeTelegramLinkCode(link[1]);
    return isTelegramLinkCode(code) ? code : null;
  }
  return null;
}

function cleanIntentText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[إأآ]/g, "ا")
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[.!؟?،,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TELEGRAM_WORD =
  "(?:تيلي\\s*(?:غرام|جرام|قرام)|تلي\\s*(?:غرام|جرام)|تل\\s*(?:غرام|جرام)|telegram|tg)";
const LINK_VERB =
  "(?:ربط|ربطني|اربط|اربطني|لينك|كود|رمز|تحويل|حول|نقل|انقل|link|connect)";
const LINK_OBJECT = "(?:حسابي|الحساب|المحادثة|المحادثه)?";
const LINK_PREP = "(?:مع|في|على|ل|ب|الى)?";

/**
 * WhatsApp / site intent: "اربط تيليغرام", "ربط حسابي مع Telegram", "/link"...
 * Deliberately narrow so ordinary questions about Telegram stay with the brain.
 */
export function parseTelegramLinkRequest(text: string): boolean {
  const clean = cleanIntentText(text);
  if (!clean) return false;
  if (/^\/(?:link|telegram)(?:@\w+)?$/.test(clean)) return true;
  const forward = new RegExp(
    `^${LINK_VERB}\\s*${LINK_OBJECT}\\s*${LINK_PREP}\\s*${TELEGRAM_WORD}$`,
  );
  if (forward.test(clean)) return true;
  const backward = new RegExp(
    `^${TELEGRAM_WORD}\\s+${LINK_VERB}\\s*${LINK_OBJECT}$`,
  );
  return backward.test(clean);
}

/** Builds the t.me deep link that opens the bot with the code prefilled. */
export function buildTelegramDeepLink(
  username: string | null | undefined,
  code: string,
): string | null {
  const clean = (username ?? "")
    .trim()
    .replace(/^@+/, "")
    .replace(/^https?:\/\/t\.me\//i, "")
    .replace(/\/+$/, "");
  if (!/^[A-Za-z0-9_]{4,64}$/.test(clean)) return null;
  const normalized = normalizeTelegramLinkCode(code);
  if (!isTelegramLinkCode(normalized)) return null;
  return `https://t.me/${clean}?start=${TELEGRAM_LINK_START_PREFIX}${normalized}`;
}

export interface TelegramLinkInstructionsInput {
  code: string;
  deepLink?: string | null;
  botUsername?: string | null;
  minutes?: number;
}

/** WhatsApp reply: one tap or one command, code valid for 15 minutes. */
export function telegramLinkInstructionsText(input: TelegramLinkInstructionsInput): string {
  const code = normalizeTelegramLinkCode(input.code);
  const minutes = input.minutes ?? TELEGRAM_LINK_CODE_TTL_MINUTES;
  const bot = (input.botUsername ?? "").trim().replace(/^@+/, "");
  const lines = [
    "باش تربط Telegram بنفس حساب Sahbi متاعك (نفس المحادثة والذاكرة):",
  ];
  if (input.deepLink) {
    lines.push(`1) اضغط هنا: ${input.deepLink}`);
    lines.push(`2) وإلا حلّ ${bot ? `@${bot}` : "البوت"} واكتب: /start ${TELEGRAM_LINK_START_PREFIX}${code}`);
  } else {
    lines.push(
      `حلّ ${bot ? `@${bot}` : "بوت Sahbi"} على Telegram واكتب: /start ${TELEGRAM_LINK_START_PREFIX}${code}`,
    );
  }
  lines.push(`الكود صالح ${minutes} دقيقة وكينستعمل مرة وحدة.`);
  return lines.join("\n");
}

export function createSupabaseTelegramLinkCodeStore(): TelegramLinkCodeStore {
  const admin = () => getSupabaseAdmin();

  return {
    async issue(userId, now = new Date()) {
      // Best effort: drop previous unused codes for this account.
      await admin()
        .from("telegram_link_codes")
        .delete()
        .eq("user_id", userId)
        .is("used_at", null);

      const expiresAt = new Date(now.getTime() + TELEGRAM_LINK_CODE_TTL_MS).toISOString();
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = generateTelegramLinkCode();
        const { error } = await admin().from("telegram_link_codes").insert({
          code,
          user_id: userId,
          expires_at: expiresAt,
        });
        if (!error) return { code, expiresAt };
        if (error.code !== "23505") throw new Error(error.message);
      }
      throw new Error("Could not allocate a Telegram link code.");
    },

    async consume(rawCode, now = new Date()) {
      const code = normalizeTelegramLinkCode(rawCode);
      if (!isTelegramLinkCode(code)) return { ok: false, reason: "invalid" };

      const { data, error } = await admin()
        .from("telegram_link_codes")
        .select("code,user_id,expires_at,used_at")
        .eq("code", code)
        .maybeSingle();
      if (error) throw new Error(error.message);
      const row = data as
        | { code: string; user_id: string; expires_at: string; used_at: string | null }
        | null;
      if (!row) return { ok: false, reason: "invalid" };
      if (row.used_at) return { ok: false, reason: "used" };
      if (Date.parse(row.expires_at) <= now.getTime()) return { ok: false, reason: "expired" };

      const nowIso = now.toISOString();
      const { data: claimed, error: claimError } = await admin()
        .from("telegram_link_codes")
        .update({ used_at: nowIso })
        .eq("code", code)
        .is("used_at", null)
        .gt("expires_at", nowIso)
        .select("user_id")
        .maybeSingle();
      if (claimError) throw new Error(claimError.message);
      const userId = (claimed as { user_id?: string } | null)?.user_id;
      if (!userId) return { ok: false, reason: "used" };
      return { ok: true, userId };
    },
  };
}
