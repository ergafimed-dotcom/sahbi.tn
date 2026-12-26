/**
 * Telegram Bot API helpers: update parsing, secret check and sending.
 *
 * Pure and injectable (`fetchImpl`) so the bot is unit tested without the
 * network. The bot is the free secondary channel: every answer and reminder
 * delivered through Telegram costs nothing on Meta's WhatsApp billing.
 */

import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";

import { splitMessage } from "@/whatsapp/text-split";

export const TELEGRAM_TEXT_LIMIT = 4096;
/** Leave room for emoji code points counted as two UTF-16 units. */
export const TELEGRAM_SAFE_CHUNK = 3800;

export interface TelegramBaseMessage {
  updateId: number;
  chatId: string;
  userId: string;
  username?: string;
}

export interface TelegramTextEvent extends TelegramBaseMessage {
  kind: "text";
  text: string;
}

export interface TelegramContactEvent extends TelegramBaseMessage {
  kind: "contact";
  phone: string;
  /** Telegram user id of the shared contact, when present. */
  contactUserId?: string;
}

export type TelegramEvent = TelegramTextEvent | TelegramContactEvent;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | undefined {
  if (typeof value === "string") {
    const text = value.trim();
    return text.length > 0 ? text : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

/**
 * Defensive extraction of the one inbound event a Telegram update can carry.
 * Returns null for edits, callbacks, channels and malformed payloads.
 */
export function parseTelegramUpdate(payload: unknown): TelegramEvent | null {
  if (!isRecord(payload)) return null;
  const updateId =
    typeof payload.update_id === "number" && Number.isFinite(payload.update_id)
      ? payload.update_id
      : 0;

  const message = isRecord(payload.message)
    ? payload.message
    : isRecord(payload.edited_message)
      ? payload.edited_message
      : null;
  if (!message) return null;

  const chat = isRecord(message.chat) ? message.chat : null;
  const from = isRecord(message.from) ? message.from : null;
  const chatId = nonEmpty(chat?.id);
  const userId = nonEmpty(from?.id);
  if (!chatId || !userId) return null;

  const username = nonEmpty(from?.username);
  const base: TelegramBaseMessage = {
    updateId,
    chatId,
    userId,
    ...(username ? { username } : {}),
  };

  const text = nonEmpty(message.text);
  if (text) return { ...base, kind: "text", text };

  const contact = isRecord(message.contact) ? message.contact : null;
  const phone = nonEmpty(contact?.phone_number);
  if (phone) {
    const contactUserId = nonEmpty(contact?.user_id);
    return {
      ...base,
      kind: "contact",
      phone,
      ...(contactUserId ? { contactUserId } : {}),
    };
  }

  return null;
}

/** Constant-time check of X-Telegram-Bot-Api-Secret-Token. */
export function verifyTelegramSecret(header: string | null, secret: string): boolean {
  const expected = secret.trim();
  if (!expected || !header) return false;
  const a = Buffer.from(header.trim(), "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Keyboard that asks the user to share their own phone number (verified). */
export const TELEGRAM_CONTACT_KEYBOARD = {
  keyboard: [[{ text: "📱 اربط رقمي مع Sahbi", request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
} as const;

export const TELEGRAM_REMOVE_KEYBOARD = { remove_keyboard: true } as const;

export interface TelegramSendConfig {
  token: string;
  apiBase?: string;
  fetchImpl?: typeof fetch;
}

export interface TelegramSendInput {
  chatId: string;
  text: string;
  replyMarkup?: unknown;
  disableWebPagePreview?: boolean;
}

export interface TelegramSendResult {
  messageIds: string[];
}

async function callTelegram(
  config: TelegramSendConfig,
  method: string,
  body: Record<string, unknown>,
): Promise<unknown> {
  const fetchImpl = config.fetchImpl ?? fetch;
  const base = (config.apiBase ?? "https://api.telegram.org").replace(/\/+$/, "");
  const response = await fetchImpl(`${base}/bot${config.token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const detail = await response.text().catch(() => "");
  let parsed: unknown = null;
  try {
    parsed = detail ? JSON.parse(detail) : null;
  } catch {
    parsed = null;
  }
  const ok = isRecord(parsed) ? parsed.ok === true : response.ok;
  if (!response.ok || !ok) {
    const description =
      isRecord(parsed) && typeof parsed.description === "string"
        ? parsed.description.slice(0, 200)
        : detail.slice(0, 200);
    throw new Error(`Telegram ${method} failed (${response.status}): ${description}`);
  }
  return parsed;
}

/**
 * Sends text to a Telegram chat, splitting only above Telegram's own 4096-char
 * limit. Telegram charges per bot, never per message, so a long answer is
 * still free.
 */
export async function sendTelegramText(
  input: TelegramSendInput,
  config: TelegramSendConfig,
): Promise<TelegramSendResult> {
  const chunks = splitMessage(input.text, TELEGRAM_SAFE_CHUNK).filter(
    (chunk) => chunk.length > 0,
  );
  const list = chunks.length > 0 ? chunks : [""];
  const messageIds: string[] = [];
  for (let index = 0; index < list.length; index += 1) {
    const payload: Record<string, unknown> = {
      chat_id: input.chatId,
      text: list[index],
      ...(input.disableWebPagePreview !== false
        ? { link_preview_options: { is_disabled: true } }
        : {}),
    };
    // The reply keyboard belongs to the last chunk only.
    if (input.replyMarkup !== undefined && index === list.length - 1) {
      payload.reply_markup = input.replyMarkup;
    }
    const result = await callTelegram(config, "sendMessage", payload);
    const messageId = isRecord(result) && isRecord(result.result)
      ? nonEmpty(result.result.message_id)
      : undefined;
    if (messageId) messageIds.push(messageId);
  }
  return { messageIds };
}

/** Best-effort "typing…" indicator (free, not a message). */
export async function sendTelegramTyping(
  chatId: string,
  config: TelegramSendConfig,
): Promise<void> {
  await callTelegram(config, "sendChatAction", {
    chat_id: chatId,
    action: "typing",
  });
}

/** Registers the webhook (called once by the setup endpoint). */
export async function setTelegramWebhook(
  url: string,
  secretToken: string,
  config: TelegramSendConfig,
): Promise<unknown> {
  return callTelegram(config, "setWebhook", {
    url,
    secret_token: secretToken,
    allowed_updates: ["message"],
    drop_pending_updates: false,
  });
}

export async function getTelegramWebhookInfo(
  config: TelegramSendConfig,
): Promise<unknown> {
  return callTelegram(config, "getWebhookInfo", {});
}
