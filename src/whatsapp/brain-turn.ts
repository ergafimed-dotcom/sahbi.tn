/**
 * Assembles one brain turn from a channel message: the unified system prompt
 * (skills + Tunis clock + durable memory) and the user turn (quoted context +
 * short-follow-up pointer).
 *
 * Extracted from the route so the composition is unit tested without Meta,
 * Supabase or Gemini. Pure: `now` and the history are injected.
 */

import type { BotPersona } from "@/lib/contracts/bot";
import type { GeminiTurn } from "@/lib/contracts/gemini";
import type { AccountPlan } from "@/lib/contracts/plans";
import { buildUserTurn } from "@/lib/context/follow-up";
import { buildSystemPrompt } from "@/lib/prompt/system-prompt";
import { selectSkills } from "@/skills/router";

export interface BrainPromptInput {
  /** Clean inbound text (already transcribed/analysed when media). */
  text: string;
  /** Resolved quoted message, when the user answered one. */
  quotedText?: string | null;
  /** Previous turns only: the current inbound is excluded by the builder. */
  history: readonly GeminiTurn[];
  durable?: string | null;
  degraded?: readonly string[];
  /** Editable persona from bot_config, loaded by the caller. */
  persona?: BotPersona;
  /** Optional polite nudge in favour of the Arabic script. */
  arabicInvite?: string;
  /** Current billing plan (the prompt states exactly what it unlocks). */
  plan?: AccountPlan;
  /** Active learning compass (distilled lessons); null keeps the prompt lean. */
  compass?: string | null;
  now?: Date;
  channel?: "whatsapp" | "site" | "telegram";
}

export interface BrainPrompt {
  systemPrompt: string;
  userMessage: string;
  /** Situational skills chosen for this message (core is always included). */
  skills: string[];
}

export function buildBrainPrompt(input: BrainPromptInput): BrainPrompt {
  const quoted = input.quotedText?.trim();
  const baseUserMessage = quoted
    ? `[En réponse à : "${quoted.slice(0, 500)}"]\n${input.text}`
    : input.text;
  const skills = selectSkills(input.text);

  return {
    systemPrompt: buildSystemPrompt({
      now: input.now ?? new Date(),
      durable: input.durable ?? null,
      skills,
      persona: input.persona,
      arabicInvite: input.arabicInvite,
      plan: input.plan,
      compass: input.compass ?? null,
      degraded: input.degraded ?? [],
      channel: input.channel ?? "whatsapp",
    }),
    userMessage: buildUserTurn(baseUserMessage, input.history),
    skills,
  };
}
