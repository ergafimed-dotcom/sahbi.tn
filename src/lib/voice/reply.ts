/**
 * Voice reply orchestration.
 *
 * Reserves the estimated seconds first, synthesizes the clips, then settles on
 * the measured duration. A provider failure refunds the whole reservation and
 * throws: the caller falls back to the text answer, so a broken TTS never
 * leaves the user without a reply.
 *
 * No WhatsApp or Supabase client is created here: dependencies are injected
 * (see src/lib/voice/README.md for the wiring checklist).
 */

import { AppError } from "@/lib/contracts/errors";
import {
  VOICE_REPLY_LIMITS,
  type VoiceBudget,
  type VoiceClip,
  type VoiceReplyResult,
} from "@/lib/contracts/voice";

import { measureMp3Seconds } from "./mp3";
import { normalizeClipSeconds, planVoiceClips, settleVoiceBudget } from "./plan";
import type { SpeechSynthesisOutput, SpeechSynthesizer } from "./providers";
import type { VoiceBudgetStore } from "./store";

export type VoiceReplyOutcome =
  | { status: "ready"; result: VoiceReplyResult }
  | { status: "exhausted"; budget: VoiceBudget }
  | { status: "unavailable"; reason: "empty-text" | "no-provider" | "no-clips" };

export interface SynthesizeVoiceReplyInput {
  userId: string;
  /** The final text answer, already stripped of internal lore. */
  text: string;
  /** Requested clip cap (5/15/25); defaults to 15. */
  clipSeconds?: number;
}

export interface VoiceReplyDeps {
  budgets: VoiceBudgetStore;
  /** Primary first; the next one is tried when a provider fails. */
  synthesizers: readonly SpeechSynthesizer[];
  /** Injectable duration reader (tests). */
  measureSeconds?: (bytes: Uint8Array, mimeType: string) => number | null;
}

export async function synthesizeVoiceReply(
  input: SynthesizeVoiceReplyInput,
  deps: VoiceReplyDeps,
): Promise<VoiceReplyOutcome> {
  const text = input.text.trim();
  if (text.length === 0) return { status: "unavailable", reason: "empty-text" };
  if (deps.synthesizers.length === 0) {
    return { status: "unavailable", reason: "no-provider" };
  }

  const before = await deps.budgets.status(input.userId);
  if (before.remainingSeconds < VOICE_REPLY_LIMITS.minClipSeconds) {
    return { status: "exhausted", budget: before };
  }

  const planOptions = {
    capSeconds: normalizeClipSeconds(input.clipSeconds),
    maxTotalSeconds: before.remainingSeconds,
  };
  const plans = planVoiceClips(text, planOptions);
  if (plans.length === 0) return { status: "unavailable", reason: "no-clips" };

  const requested = plans.reduce((sum, plan) => sum + plan.estimatedSeconds, 0);
  const claim = await deps.budgets.claim(input.userId, requested);
  if (claim.grantedSeconds <= 0) {
    return { status: "exhausted", budget: claim.budget };
  }

  // Keep only the clips the reservation actually covers.
  const accepted: typeof plans = [];
  let reserved = 0;
  for (const plan of plans) {
    if (reserved + plan.estimatedSeconds > claim.grantedSeconds) break;
    accepted.push(plan);
    reserved += plan.estimatedSeconds;
  }
  if (accepted.length === 0) {
    const budget = await deps.budgets
      .settle(input.userId, claim.grantedSeconds, 0)
      .catch(() => before);
    return { status: "exhausted", budget };
  }

  const measure =
    deps.measureSeconds ?? ((bytes: Uint8Array) => measureMp3Seconds(bytes));

  const clips: VoiceClip[] = [];
  let spent = 0;
  let servedBy: SpeechSynthesizer["provider"] | null = null;
  let lastError: unknown;

  try {
    for (const plan of accepted) {
      let output: SpeechSynthesisOutput | null = null;
      for (const synthesizer of deps.synthesizers) {
        try {
          output = await synthesizer.synthesize({ text: plan.text });
          servedBy = synthesizer.provider;
          break;
        } catch (error) {
          lastError = error;
        }
      }
      if (!output) {
        throw (
          lastError ??
          new AppError("VOICE_ERROR", "No speech provider could synthesize the clip.")
        );
      }

      const measured = measure(output.bytes, output.mimeType);
      const seconds = Math.max(
        0.1,
        Math.min(plan.maxSeconds, measured ?? plan.estimatedSeconds),
      );
      clips.push({
        text: plan.text,
        estimatedSeconds: plan.estimatedSeconds,
        bytes: output.bytes,
        mimeType: output.mimeType,
        provider: output.provider,
        voice: output.voice,
        seconds,
      });
      spent += seconds;
      if (spent >= claim.grantedSeconds) break;
    }
  } catch (error) {
    await deps.budgets.settle(input.userId, claim.grantedSeconds, 0).catch(() => {});
    throw error;
  }

  if (clips.length === 0 || servedBy === null) {
    const budget = await deps.budgets
      .settle(input.userId, claim.grantedSeconds, 0)
      .catch(() => before);
    return { status: "exhausted", budget };
  }

  const charged = Math.min(spent, claim.grantedSeconds);
  const budget = await deps.budgets
    .settle(input.userId, claim.grantedSeconds, charged)
    .catch(() => settleVoiceBudget(before, claim.grantedSeconds, charged));

  return {
    status: "ready",
    result: {
      clips,
      spentSeconds: charged,
      budget,
      provider: servedBy,
    },
  };
}
