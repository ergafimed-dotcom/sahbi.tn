/**
 * Reminder delivery with the WhatsApp 24-hour window fallback.
 *
 * Free-form text only works inside Meta's 24-hour customer service window.
 * Outside it Meta answers 131047 and the reminder would be lost, so when a
 * template is configured we resend the same reminder as an approved template.
 */

import { sendMetaTemplate, sendMetaText } from "@/whatsapp";
import type { OutboundGuard } from "@/whatsapp/outbound-guard";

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
  return async (input) => {
    try {
      return await sendMetaText(
        { to: input.to, text: input.text, dedupeKey: input.dedupeKey },
        sendConfig,
      );
    } catch (error) {
      if (!isWhatsAppSessionWindowError(error) || !config.templateName) throw error;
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
    }
  };
}
