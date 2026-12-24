/**
 * Email verification for the site: a 6-digit code sent through Resend.
 *
 * The code is never stored in clear: the API keeps an HMAC-SHA256 digest
 * (`emailCodeHash`) and the database only ever sees the digest. The email
 * itself is sent with a plain `fetch` to the Resend REST API, so the project
 * needs no extra dependency. Everything here is server-only.
 */

import { createHmac, randomInt } from "node:crypto";

import { SERVER_ENV } from "@/lib/contracts/env";

export const EMAIL_CODE_LENGTH = 6;
/** A code stays valid for 15 minutes. */
export const EMAIL_CODE_TTL_SECONDS = 15 * 60;
/** Wrong guesses allowed per code before it must be requested again. */
export const EMAIL_CODE_MAX_ATTEMPTS = 5;
/** At most 5 codes per address per hour (also enforced in the database). */
export const EMAIL_CODE_MAX_PER_WINDOW = 5;
export const EMAIL_CODE_WINDOW_SECONDS = 60 * 60;
/** Sender used when SAHBI_EMAIL_FROM is missing or blank. */
export const DEFAULT_EMAIL_FROM = "Sahbi <bonjour@sahbi.tn>";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

export function normalizeEmail(raw: string | null | undefined): string {
  return (raw ?? "").trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length >= 5 && email.length <= 200 && EMAIL_RE.test(email);
}

/** Zero-padded 6-digit code, uniformly random. */
export function generateEmailCode(): string {
  return String(randomInt(0, 10 ** EMAIL_CODE_LENGTH)).padStart(EMAIL_CODE_LENGTH, "0");
}

/**
 * Digest stored in the database. The key is a server secret: a leaked digest
 * cannot be brute-forced through the 1 000 000 possible codes without it.
 */
export function emailCodeHash(email: string, code: string): string {
  const key =
    process.env[SERVER_ENV.sahbiEmailSecret]?.trim() ||
    process.env[SERVER_ENV.supabaseServiceRoleKey]?.trim() ||
    "sahbi-email-code";
  return createHmac("sha256", key)
    .update(`${normalizeEmail(email)}:${code.trim()}`)
    .digest("hex");
}

/** `karim@example.com` -> `k•••••@example.com` (never echoes the address). */
export function maskEmail(email: string): string {
  const [user, domain] = normalizeEmail(email).split("@");
  if (!user || !domain) return "•••";
  const head = user.slice(0, 1);
  const dots = "•".repeat(Math.max(user.length - 1, 1));
  return `${head}${dots}@${domain}`;
}

/** `SAHBI_EMAIL_FROM`, with the quotes some dashboards keep, or the default. */
export function emailFrom(): string {
  const raw = process.env[SERVER_ENV.sahbiEmailFrom]?.trim();
  const clean = (raw ?? "").replace(/^["']|["']$/g, "").trim();
  return clean || DEFAULT_EMAIL_FROM;
}

export function emailDeliveryConfigured(): boolean {
  return Boolean(process.env[SERVER_ENV.resendApiKey]?.trim());
}

/**
 * Local only: returns the code in the API response so the flow can be tested
 * without an inbox. Never true in production, whatever the environment says.
 */
export function emailDevEcho(): boolean {
  return (
    process.env.NODE_ENV !== "production" &&
    process.env[SERVER_ENV.sahbiEmailDevEcho]?.trim() === "1"
  );
}

export interface EmailSendResult {
  ok: boolean;
  id?: string;
  reason?: "not_configured" | "rejected" | "network";
  detail?: string;
}

function emailCopy(code: string, lang: "fr" | "ar"): { subject: string; text: string; html: string } {
  const minutes = Math.round(EMAIL_CODE_TTL_SECONDS / 60);

  if (lang === "ar") {
    const subject = `كود Sahbi: ${code}`;
    const text = [
      "أهلا صاحبي 👋",
      "",
      `كود التفعيل متاعك: ${code}`,
      `صالح ${minutes} دقيقة.`,
      "",
      "اكتبو في نافذة المحادثة على sahbi.tn باش تفتح حسابك بـ 200 نقطة.",
      "إذا ما طلبتش الكود، تجاهل الرسالة.",
      "",
      "Sahbi — صاحبي",
    ].join("\n");
    const html = `<div dir="rtl" style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;background:#fdf8ee;padding:24px;color:#16130f">
  <div style="max-width:520px;margin:0 auto;background:#fff;border:3px solid #16130f;border-radius:24px;padding:24px">
    <p style="margin:0 0 4px;font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:#6b6459">Sahbi · sahbi.tn</p>
    <h1 style="margin:0 0 12px;font-size:22px">أهلا صاحبي 👋</h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6">هذا كود التفعيل متاعك:</p>
    <p style="margin:0 0 16px;font-size:34px;font-weight:800;letter-spacing:.28em;direction:ltr;text-align:center;background:#fff8e0;border:2px dashed #16130f;border-radius:16px;padding:14px">${code}</p>
    <p style="margin:0 0 8px;font-size:14px;line-height:1.6">صالح ${minutes} دقيقة. اكتبو في نافذة المحادثة على <a href="https://sahbi.tn" style="color:#00795f">sahbi.tn</a> باش تفتح حسابك بـ 200 نقطة.</p>
    <p style="margin:16px 0 0;font-size:12px;color:#6b6459">إذا ما طلبتش الكود، تجاهل الرسالة.</p>
  </div>
</div>`;
    return { subject, text, html };
  }

  const subject = `Ton code Sahbi : ${code}`;
  const text = [
    "Salut 👋",
    "",
    `Ton code de vérification : ${code}`,
    `Il est valable ${minutes} minutes.`,
    "",
    "Entre-le dans la fenêtre de chat sur sahbi.tn pour ouvrir ton compte avec 200 points.",
    "Si tu n'as rien demandé, ignore cet email.",
    "",
    "Sahbi — sahbi.tn",
  ].join("\n");
  const html = `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;background:#fdf8ee;padding:24px;color:#16130f">
  <div style="max-width:520px;margin:0 auto;background:#fff;border:3px solid #16130f;border-radius:24px;padding:24px">
    <p style="margin:0 0 4px;font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:#6b6459">Sahbi · sahbi.tn</p>
    <h1 style="margin:0 0 12px;font-size:22px">Salut 👋</h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6">Voici ton code de vérification :</p>
    <p style="margin:0 0 16px;font-size:34px;font-weight:800;letter-spacing:.28em;text-align:center;background:#fff8e0;border:2px dashed #16130f;border-radius:16px;padding:14px">${code}</p>
    <p style="margin:0 0 8px;font-size:14px;line-height:1.6">Valable ${minutes} minutes. Entre-le dans la fenêtre de chat sur <a href="https://sahbi.tn" style="color:#00795f">sahbi.tn</a> pour ouvrir ton compte avec 200 points.</p>
    <p style="margin:16px 0 0;font-size:12px;color:#6b6459">Si tu n'as rien demandé, ignore cet email.</p>
  </div>
</div>`;
  return { subject, text, html };
}

/** Sends the code through Resend. Never throws: the route maps the result. */
export async function sendEmailCode(input: {
  to: string;
  code: string;
  lang?: "fr" | "ar";
}): Promise<EmailSendResult> {
  const key = process.env[SERVER_ENV.resendApiKey]?.trim();
  if (!key) return { ok: false, reason: "not_configured" };

  const { subject, text, html } = emailCopy(input.code, input.lang ?? "fr");

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: emailFrom(),
        to: [normalizeEmail(input.to)],
        subject,
        text,
        html,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      name?: string;
    };

    if (!response.ok) {
      return {
        ok: false,
        reason: "rejected",
        detail: payload.message ?? payload.name ?? `HTTP ${response.status}`,
      };
    }

    return { ok: true, id: payload.id };
  } catch (error) {
    return {
      ok: false,
      reason: "network",
      detail: error instanceof Error ? error.message : "unknown",
    };
  }
}
