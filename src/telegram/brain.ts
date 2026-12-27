/**
 * Production brain entry for Telegram replies.
 *
 * Same single Sahbi brain as WhatsApp (system prompt + history + native tool
 * calling), but billed nowhere on Meta: the answer leaves through the
 * Telegram Bot API. Identity comes from the linked phone number, never from
 * model arguments.
 */

import { runBrainTurn } from "@/brain";
import { brainToolDeclarations, executeBrainTool } from "@/brain/tools";
import { generateContentTurn } from "@/lib/gemini/client";
import { aiTargets, runWithFallback } from "@/lib/ai/router";
import { buildTurnContext } from "@/lib/context/builder";
import { createSupabaseContextStore } from "@/lib/context/supabase-store";
import { GEMINI_MODELS } from "@/lib/contracts/gemini";
import { isAccountPlan } from "@/lib/contracts/plans";
import { activeCompass } from "@/lib/learning";
import { logger } from "@/lib/logger";
import { canUseTool } from "@/lib/plans/policy";
import { getSupabaseAdmin } from "@/lib/supabase/client";
import { stripEmDashes } from "@/lib/text/style";
import { createSupabaseMemoryService } from "@/memory";
import { buildBrainPrompt } from "@/whatsapp/brain-turn";

export const TELEGRAM_BRAIN_ERROR_REPLY =
  "سمحني يا صاحبي، ما نجحتش نجاوبك توّة. عاود جرب بعد شوية 🙏";

export interface TelegramBrainInput {
  phone: string;
  chatId: string;
  text: string;
  /** Update id used to keep stored turns unique; optional in practice. */
  messageKey?: string;
}

async function saveTurn(input: {
  userId: string;
  role: "user" | "assistant";
  content: string;
  key: string;
}): Promise<void> {
  try {
    await getSupabaseAdmin()
      .from("messages")
      .upsert(
        {
          user_id: input.userId,
          wa_message_id: input.key,
          role: input.role,
          content: input.content,
          model: input.role === "assistant" ? "sahbi-telegram" : null,
        },
        { onConflict: "wa_message_id", ignoreDuplicates: true },
      );
  } catch {
    // Conversation logging is best effort and never blocks an answer.
  }
}

export async function runTelegramBrain(input: TelegramBrainInput): Promise<string> {
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(input.phone);
  const plan = isAccountPlan(user.plan) ? user.plan : "free";

  const context = await buildTurnContext({
    store: createSupabaseContextStore(),
    userId: user.id,
  });
  const compass = await activeCompass().catch(() => null);
  const { systemPrompt, userMessage } = buildBrainPrompt({
    text: input.text,
    history: context.history,
    durable: context.durable,
    degraded: context.degraded,
    plan,
    compass,
    channel: "telegram",
  });

  const keyBase = input.messageKey ?? `${input.chatId}:${Date.now()}`;
  await saveTurn({
    userId: user.id,
    role: "user",
    content: input.text,
    key: `tg:${keyBase}:in`,
  });

  const tools = brainToolDeclarations().filter((tool) => canUseTool(plan, tool.name));
  const result = await runBrainTurn({
    model: GEMINI_MODELS.free,
    systemPrompt,
    history: context.history,
    userMessage,
    timeoutMs: 30_000,
    tools,
    generate: (turn) =>
      runWithFallback(
        "chat",
        (target, budget) => {
          if (target.provider !== "gemini") {
            throw new Error("Groq ne sert pas le cerveau (appels d'outils).");
          }
          return generateContentTurn({
            ...turn,
            model: target.model,
            timeoutMs: budget.timeoutMs ?? turn.timeoutMs,
            credential: { apiKey: target.apiKey, baseUrl: target.baseUrl },
          });
        },
        {
          targets: aiTargets("chat").filter((target) => target.provider === "gemini"),
          maxTotalMs: 30_000,
          attemptTimeoutMs: 20_000,
        },
      ),
    executeTool: async (call) => {
      if (!canUseTool(plan, call.name)) {
        return {
          text: "هذه الوظيفة محجوبة على الباقة الحالية (Pro / Studio Pro).",
          isError: false,
        };
      }
      return executeBrainTool({
        name: call.name,
        args: call.args,
        phone: input.phone,
        userId: user.id,
        channel: "telegram",
      });
    },
  });

  const answer = stripEmDashes(result.text).trim() || TELEGRAM_BRAIN_ERROR_REPLY;
  await saveTurn({
    userId: user.id,
    role: "assistant",
    content: answer,
    key: `tg:${keyBase}:out`,
  });
  logger.info("telegram.brain_processed", {
    tools: result.toolCalls.length,
    rounds: result.rounds,
  });
  return answer;
}
