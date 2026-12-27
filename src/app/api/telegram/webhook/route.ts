/**
 * Public Telegram Bot webhook.
 *
 * Configure it once with POST /api/telegram/setup (protected by the cron/MCP
 * secret) after setting TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and
 * TELEGRAM_BOT_USERNAME. Answers are free on Telegram, so this channel keeps
 * working even after the WhatsApp Service quota is used up.
 */

import { waitUntil } from "@vercel/functions";

import { SERVER_ENV } from "@/lib/contracts/env";
import { getServerEnv } from "@/lib/env/server";
import { logger } from "@/lib/logger";
import { handleTelegramEvent } from "@/telegram/bot";
import { runTelegramBrain } from "@/telegram/brain";
import { buildTelegramRemindersText } from "@/telegram/commands";
import {
  parseTelegramUpdate,
  sendTelegramText,
  sendTelegramTyping,
  verifyTelegramSecret,
  type TelegramSendInput,
} from "@/telegram/client";
import { createSupabaseTelegramLinkCodeStore } from "@/telegram/link-codes";
import { createSupabaseTelegramLinkStore } from "@/telegram/links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(): Promise<Response> {
  return new Response("OK", { status: 200 });
}

export async function POST(request: Request): Promise<Response> {
  let token = "";
  let secret = "";
  try {
    const env = getServerEnv();
    token = env[SERVER_ENV.telegramBotToken] ?? "";
    secret = env[SERVER_ENV.telegramWebhookSecret] ?? "";
  } catch {
    return new Response("Server Misconfigured", { status: 503 });
  }
  if (!token || !secret) return new Response("Server Misconfigured", { status: 503 });

  if (
    !verifyTelegramSecret(
      request.headers.get("x-telegram-bot-api-secret-token"),
      secret,
    )
  ) {
    logger.warn("telegram.invalid_secret");
    return new Response("Unauthorized", { status: 401 });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  const event = parseTelegramUpdate(payload);
  if (!event) return new Response("OK", { status: 200 });

  const config = { token };
  const work = handleTelegramEvent(event, {
    links: createSupabaseTelegramLinkStore(),
    linkCodes: createSupabaseTelegramLinkCodeStore(),
    listReminders: buildTelegramRemindersText,
    send: async (input: { chatId: string; text: string; replyMarkup?: unknown }) => {
      const sendInput: TelegramSendInput = {
        chatId: input.chatId,
        text: input.text,
        ...(input.replyMarkup !== undefined ? { replyMarkup: input.replyMarkup } : {}),
      };
      await sendTelegramText(sendInput, config);
    },
    brainReply: async (input) => {
      await sendTelegramTyping(input.chatId, config).catch(() => {});
      return runTelegramBrain({
        phone: input.phone,
        chatId: input.chatId,
        text: input.text,
        messageKey: `${input.chatId}:${event.updateId}`,
      });
    },
    logger,
  }).catch((error) => {
    logger.error("telegram.update_failed", {
      update_id: event.updateId,
      error: error instanceof Error ? error.message : String(error),
    });
  });

  try {
    // Telegram gets a fast 200; the answer is produced in the background.
    waitUntil(work);
  } catch {
    void work;
  }
  return new Response("OK", { status: 200 });
}
