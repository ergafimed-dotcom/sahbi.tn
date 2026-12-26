/**
 * Public (browser-safe) environment. Only NEXT_PUBLIC_* variables belong here.
 *
 * NOTE: Next.js inlines public env vars at build time only when accessed
 * statically as `process.env.NEXT_PUBLIC_X` - hence the literal accesses below
 * instead of computed keys. The names are documented in contracts/env.ts.
 */

import { OPENING_MESSAGE } from "@/lib/contracts/brand";
import { ENV_DEFAULTS } from "@/lib/contracts/env";

export interface PublicEnv {
  /** E.164 WhatsApp business number, or null when not configured. */
  whatsappNumber: string | null;
  siteUrl: string;
  /** Pre-filled WhatsApp greeting. */
  openingMessage: string;
  /** Secondary channels: null until a real Sahbi link is configured. */
  telegramUrl: string | null;
  signalUrl: string | null;
  elementUrl: string | null;
}

function optional(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export function getPublicEnv(): PublicEnv {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const openingMessage = process.env.NEXT_PUBLIC_OPENING_MESSAGE?.trim();
  // Telegram deep link: explicit URL wins, otherwise build it from the bot
  // username so one env variable is enough to light the button up.
  const telegramUsername = (
    process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME ??
    process.env.TELEGRAM_BOT_USERNAME ??
    ""
  )
    .trim()
    .replace(/^@/, "");
  const telegramUrl =
    optional(process.env.NEXT_PUBLIC_TELEGRAM_URL) ??
    (telegramUsername ? `https://t.me/${telegramUsername}?start=sahbi` : null);
  return {
    whatsappNumber: optional(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER),
    siteUrl: siteUrl && siteUrl.length > 0 ? siteUrl : ENV_DEFAULTS.siteUrl,
    openingMessage:
      openingMessage && openingMessage.length > 0 ? openingMessage : OPENING_MESSAGE,
    telegramUrl,
    signalUrl: optional(process.env.NEXT_PUBLIC_SIGNAL_URL),
    elementUrl: optional(process.env.NEXT_PUBLIC_ELEMENT_URL),
  };
}
