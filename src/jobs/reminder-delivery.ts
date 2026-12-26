/**
 * Reminder delivery with the WhatsApp 24-hour window fallback.
 *
 * Free-form text only works inside Meta's 24-hour customer service window.
 * Outside it Meta answers 131047 and the reminder would be lost, so when a
 * template is configured we resend the same reminder as an approved template.
 *
 * Cost controls (Meta pricing, Oct 2026):
 *  - inside the 24h window a free-form reminder is a Service message (free
 *    within the 1000/month allowance), so it stays on WhatsApp;
 *  - outside it, a Telegram-linked user gets the SAME reminder on Telegram
 *    for free instead of a paid Utility template;
 *  - otherwise a Utility template is sent directly (no wasted free-form
 *    attempt) once, with a stable dedupe key so retries never repeat it.
 */

import { sendMetaTemplate, sendMetaText } from "@/whatsapp";
import type { OutboundGuard } from "@/whatsapp/outbound-guard";

/** Meta's customer service window: 24 hours after the user's last message. */
export const SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;

export function isWhatsAppSessionWindowError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const details =
    error !== null && typeof error === "object" && "message" in error
      ? String((error as { message?: unknown }).message ?? "")
      : "";
  const combined = `${message} ${details}`;
  return /131047|re-engagement|reengagement|24\s*hours?|session\s*window|outside.*window/i.test(
    combined,
  );
}

/**
 * True when the user's last inbound message is recent enough for free-form
 * Service messages. Unknown timestamps are treated as outside the window so
 * the caller prefers the always-allowed channels.
 */
export function isWithinSessionWindow(
  lastUserMessageAt: string | Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (lastUserMessageAt === null || lastUserMessageAt === undefined) return false;
  const at =
    typeof lastUserMessageAt === "string"
      ? Date.parse(lastUserMessageAt)
      : lastUserMessageAt.getTime();
  if (!Number.isFinite(at)) return false;
  // A slightly future timestamp (clock skew) still counts as an open window.
  return now.getTime() - at < SESSION_WINDOW_MS;
}

export interface ReminderSenderConfig {
  accessToken: string;
  phoneNumberId: string;
  apiVersion: string;
  /** Approved template name; empty disables the fallback. */
  templateName?: string;
  /** Template language code (e.g. "ar", "ar_TN", "fr"). */
  templateLanguage?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Central outbound guard (defaults to the env-backed Supabase guard). */
  guard?: OutboundGuard;
}

export type ReminderSender = (input: {
  to: string;
  text: string;
  dedupeKey?: string;
  /** Known-outside-window: skip the free-form attempt and go straight to the template. */
  forceTemplate?: boolean;
}) => Promise<string[]>;

export function createReminderSender(config: ReminderSenderConfig): ReminderSender {
  const sendConfig = {
    accessToken: config.accessToken,
    phoneNumberId: config.phoneNumberId,
    apiVersion: config.apiVersion,
    ...(config.fetchImpl ? { fetchImpl: config.fetchImpl } : {}),
    ...(config.sleep ? { sleep: config.sleep } : {}),
    ...(config.guard ? { guard: config.guard } : {}),
  };
  const template = async (input: {
    to: string;
    text: string;
    dedupeKey?: string;
  }): Promise<string[]> => {
    if (!config.templateName) throw new Error("No reminder template configured.");
    return sendMetaTemplate(
      {
        to: input.to,
        name: config.templateName,
        language: config.templateLanguage || "ar",
        bodyParams: [input.text],
        ...(input.dedupeKey ? { dedupeKey: `${input.dedupeKey}:template` } : {}),
      },
      sendConfig,
    );
  };
  return async (input) => {
    // Outside the window and no Telegram link: a Utility template is the
    // only channel. Sending it directly avoids a guaranteed 131047 error.
    if (input.forceTemplate && config.templateName) {
      return template(input);
    }
    try {
      return await sendMetaText(
        { to: input.to, text: input.text, dedupeKey: input.dedupeKey },
        sendConfig,
      );
    } catch (error) {
      if (!isWhatsAppSessionWindowError(error) || !config.templateName) throw error;
      return template(input);
    }
  };
}
