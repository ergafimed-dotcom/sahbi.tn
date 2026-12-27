/**
 * Telegram bot conversation logic, independent of HTTP and Supabase.
 *
 * Flow:
 *   1. `/start` (or any first message) asks the person to share their own
 *      phone with Telegram's verified `request_contact` button.
 *   2. A contact that belongs to the sender is normalized to E.164 and linked
 *      to the Sahbi account behind that number.
 *   3. Every text from a linked chat goes to the Sahbi brain; replies go back
 *      through Telegram (free, no Meta billing).
 *   4. `/stop` or `/unlink` detaches the chat immediately.
 */

import { normalizePhone } from "@/lib/phone";

import {
  TELEGRAM_CONTACT_KEYBOARD,
  TELEGRAM_REMOVE_KEYBOARD,
  type TelegramEvent,
} from "./client";
import { parseTelegramLinkCommand, type TelegramLinkCodeStore } from "./link-codes";
import type { TelegramLinkStore } from "./links";

export interface TelegramBotLogger {
  info?(event: string, fields?: Record<string, unknown>): void;
  warn?(event: string, fields?: Record<string, unknown>): void;
  error?(event: string, fields?: Record<string, unknown>): void;
}

export interface TelegramBotDeps {
  links: TelegramLinkStore;
  send(input: { chatId: string; text: string; replyMarkup?: unknown }): Promise<void>;
  brainReply(input: {
    phone: string;
    chatId: string;
    text: string;
    userId: string | null;
  }): Promise<string>;
  /** One-time codes issued on WhatsApp; optional in tests and old setups. */
  linkCodes?: Pick<TelegramLinkCodeStore, "consume">;
  logger?: TelegramBotLogger;
  /** Injectable normalizer for tests; defaults to normalizePhone. */
  normalize?: (raw: string) => string | null;
}

export const TELEGRAM_START_TEXT = [
  "أهلا بيك يا صاحبي 👋",
  "أنا Sahbi، المساعد متاعك على Telegram — وهنا الإجابات والتذكيرات مجانية بلا أي فاتورة واتساب.",
  "باش نربطوك بحسابك: اضغط على الزر تحت وشارك رقمك 📱",
  "أو إذا عندك كود ربط من واتساب (اكتب هناك: ربط تيليغرام) ابعثو هنا هكذا: /start link_CODE",
].join("\n");

export const TELEGRAM_LINKED_START_TEXT = [
  "أهلا بيك مرة أخرى يا صاحبي 👋",
  "حسابك مربوط ومزيان. اسألني أي شيء أو قولّي «ذكّرني...» والجواب يجيك هنا مجاناً.",
].join("\n");

export const TELEGRAM_ASK_AGAIN_TEXT =
  "باش نكمّل معاك، لازم تربط حسابك أولاً. اضغط على الزر تحت «اربط رقمي مع Sahbi» 📱 أو استعمل كود الربط من واتساب: /start link_CODE";

export const TELEGRAM_FOREIGN_CONTACT_TEXT =
  "الرقم هذا موش متاعك. اضغط على الزر وشارك رقمك أنت باش نربطوك بحسابك الصحيح 📱";

export const TELEGRAM_BAD_PHONE_TEXT =
  "ما فهمتش الرقم هذا. عاود اضغط على الزر وشارك رقمك، وإذا ما نجحش اكتب «/start» وجرب مرة أخرى.";

export const TELEGRAM_BOT_ERROR_TEXT =
  "سمحني يا صاحبي، صار مشكل صغير توّة. عاود اكتبلي بعد شوية 🙏";

export const TELEGRAM_ACCOUNT_LINKED_TEXT = [
  "✅ تم الربط يا صاحبي!",
  "حسابك مربوط مع Telegram — نفس المحادثة ونفس الذاكرة.",
  "من توّة تنجّم تسألني وتطلب تذكيرات قصيرة أو طويلة المدى (متكررة وأوقات صلاة)، وكل شيء يوصلك هنا مجاناً على Telegram.",
  "باش تفصل الربط وقت ما تحب اكتب: /stop",
].join("\n");

export const TELEGRAM_LINK_CODE_INVALID_TEXT =
  "الكود هذا موش صحيح. اطلب كود جديد من واتساب (اكتب هناك: ربط تيليغرام) وابعثو هنا: /start link_CODE";

export const TELEGRAM_LINK_CODE_EXPIRED_TEXT =
  "الكود هذا انتهت صلاحيتو (15 دقيقة). اطلب كود جديد من واتساب (اكتب: ربط تيليغرام) وعاود جرّب.";

export const TELEGRAM_LINK_CODE_USED_TEXT =
  "الكود هذا تاستعمل قبل. اطلب كود جديد من واتساب (اكتب: ربط تيليغرام) وعاود جرّب.";

export function telegramLinkedText(phone: string): string {
  return [
    "✅ تم الربط يا صاحبي!",
    `رقمك ${phone} مربوط بحساب Sahbi متاعك.`,
    "من توّة تنجّم تسألني وتطلب تذكيرات، وكل شيء يوصلك هنا مجاناً على Telegram.",
    "باش تفصل الربط وقت ما تحب اكتب: /stop",
  ].join("\n");
}

export const TELEGRAM_UNLINKED_TEXT = [
  "✅ فصلت الربط.",
  "إذا بدّلت رايك، اكتب /start وشارك رقمك من جديد.",
].join("\n");

function isCommand(text: string, ...names: string[]): boolean {
  const first = text.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  // Strip the @botname suffix Telegram adds in groups.
  const command = first.split("@")[0] ?? "";
  return names.includes(command);
}

export async function handleTelegramEvent(
  event: TelegramEvent | null,
  deps: TelegramBotDeps,
): Promise<void> {
  const logger = deps.logger;
  if (!event) return;
  const normalize =
    deps.normalize ?? ((raw: string) => {
      const parsed = normalizePhone(raw);
      return parsed.ok ? parsed.e164 : null;
    });

  const linked = await deps.links.findByChat(event.chatId).catch((error) => {
    logger?.warn?.("telegram.link_lookup_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

  if (event.kind === "contact") {
    if (event.contactUserId && event.contactUserId !== event.userId) {
      await deps.send({
        chatId: event.chatId,
        text: TELEGRAM_FOREIGN_CONTACT_TEXT,
        replyMarkup: TELEGRAM_CONTACT_KEYBOARD,
      });
      return;
    }
    const phone = normalize(event.phone);
    if (!phone) {
      await deps.send({
        chatId: event.chatId,
        text: TELEGRAM_BAD_PHONE_TEXT,
        replyMarkup: TELEGRAM_CONTACT_KEYBOARD,
      });
      return;
    }
    try {
      await deps.links.link({
        chatId: event.chatId,
        telegramUserId: event.userId,
        ...(event.username ? { username: event.username } : {}),
        phone,
      });
    } catch (error) {
      logger?.error?.("telegram.link_failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      await deps.send({ chatId: event.chatId, text: TELEGRAM_BOT_ERROR_TEXT });
      return;
    }
    logger?.info?.("telegram.linked", { chat_id: event.chatId });
    await deps.send({
      chatId: event.chatId,
      text: telegramLinkedText(phone),
      replyMarkup: TELEGRAM_REMOVE_KEYBOARD,
    });
    return;
  }

  // Text events from here on.
  if (event.kind === "text") {
    const linkCode = parseTelegramLinkCommand(event.text);
    const linkCommandAttempt = /^\/(?:start|link)(?:@\w+)?\s+link_/i.test(event.text.trim());
    if (linkCode || linkCommandAttempt) {
      const result: Awaited<ReturnType<TelegramLinkCodeStore["consume"]>> = linkCode
        ? await (deps.linkCodes
            ? deps.linkCodes.consume(linkCode)
            : Promise.resolve({ ok: false as const, reason: "invalid" as const })
          ).catch((error) => {
            logger?.warn?.("telegram.link_code_consume_failed", {
              error: error instanceof Error ? error.message : String(error),
            });
            return { ok: false as const, reason: "invalid" as const };
          })
        : { ok: false, reason: "invalid" };
      if (!result.ok) {
        const text =
          result.reason === "expired"
            ? TELEGRAM_LINK_CODE_EXPIRED_TEXT
            : result.reason === "used"
              ? TELEGRAM_LINK_CODE_USED_TEXT
              : TELEGRAM_LINK_CODE_INVALID_TEXT;
        await deps.send({ chatId: event.chatId, text });
        return;
      }
      try {
        await deps.links.linkToUser({
          chatId: event.chatId,
          userId: result.userId,
          telegramUserId: event.userId,
          ...(event.username ? { username: event.username } : {}),
        });
      } catch (error) {
        logger?.error?.("telegram.link_failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        await deps.send({ chatId: event.chatId, text: TELEGRAM_BOT_ERROR_TEXT });
        return;
      }
      logger?.info?.("telegram.linked_by_code", { chat_id: event.chatId });
      await deps.send({
        chatId: event.chatId,
        text: TELEGRAM_ACCOUNT_LINKED_TEXT,
        replyMarkup: TELEGRAM_REMOVE_KEYBOARD,
      });
      return;
    }
  }

  if (event.kind === "text" && isCommand(event.text, "/stop", "/unlink")) {
    if (linked) {
      await deps.links.unlink(event.chatId).catch(() => {});
      await deps.send({
        chatId: event.chatId,
        text: TELEGRAM_UNLINKED_TEXT,
        replyMarkup: TELEGRAM_REMOVE_KEYBOARD,
      });
    } else {
      await deps.send({
        chatId: event.chatId,
        text: TELEGRAM_START_TEXT,
        replyMarkup: TELEGRAM_CONTACT_KEYBOARD,
      });
    }
    return;
  }

  if (!linked || !linked.phone) {
    const text = isCommand(event.text, "/start", "/help")
      ? TELEGRAM_START_TEXT
      : TELEGRAM_ASK_AGAIN_TEXT;
    await deps.send({
      chatId: event.chatId,
      text,
      replyMarkup: TELEGRAM_CONTACT_KEYBOARD,
    });
    return;
  }

  if (isCommand(event.text, "/start", "/help")) {
    await deps.send({
      chatId: event.chatId,
      text: TELEGRAM_LINKED_START_TEXT,
      replyMarkup: TELEGRAM_REMOVE_KEYBOARD,
    });
    return;
  }

  try {
    const reply = await deps.brainReply({
      phone: linked.phone,
      chatId: event.chatId,
      text: event.text,
      userId: linked.userId,
    });
    const answer = reply.trim();
    if (answer.length > 0) {
      await deps.send({ chatId: event.chatId, text: answer });
    }
  } catch (error) {
    logger?.error?.("telegram.brain_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    await deps.send({ chatId: event.chatId, text: TELEGRAM_BOT_ERROR_TEXT }).catch(
      () => {},
    );
  }
}
