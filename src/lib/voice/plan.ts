/**
 * Voice reply planning: pure maths, no network, no database.
 *
 * The 120 s allowance is reserved before synthesis (estimated duration) and
 * settled afterwards on the seconds actually produced. Clips stay short so a
 * WhatsApp voice note is never a single 2-minute monologue.
 */

import {
  VOICE_REPLY_LIMITS,
  type VoiceBudget,
  type VoiceClipPlan,
  type VoiceClipSeconds,
} from "@/lib/contracts/voice";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Clamps a requested clip cap to one of 5/15/25 seconds. */
export function normalizeClipSeconds(value?: number): VoiceClipSeconds {
  if (!Number.isFinite(value)) return VOICE_REPLY_LIMITS.defaultClipSeconds;
  if ((value as number) <= 5) return 5;
  if ((value as number) <= 15) return 15;
  return 25;
}

/** Normalized budget, never negative and never above the allowance. */
export function voiceBudget(
  totalSeconds: number = VOICE_REPLY_LIMITS.totalSeconds,
  usedSeconds = 0,
): VoiceBudget {
  const total = clamp(Math.round(totalSeconds), 0, VOICE_REPLY_LIMITS.totalSeconds);
  const used = clamp(Number.isFinite(usedSeconds) ? usedSeconds : 0, 0, total);
  return {
    totalSeconds: total,
    usedSeconds: used,
    remainingSeconds: Math.max(0, total - used),
  };
}

/**
 * Estimate how long a TTS clip lasts. Arabic speech here is ~2.4 words per
 * second; punctuation adds a natural pause. Rounded up to 0.1 s so the
 * reservation is never optimistic.
 */
export function estimateSpeechSeconds(
  text: string,
  wordsPerSecond: number = VOICE_REPLY_LIMITS.wordsPerSecond,
): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (words === 0) return 0;
  const rate = wordsPerSecond > 0 ? wordsPerSecond : VOICE_REPLY_LIMITS.wordsPerSecond;
  const sentencePauses = (text.match(/[.!?؟…]+|\n/g)?.length ?? 0) * 0.4;
  const commaPauses = (text.match(/[،,;:]/g)?.length ?? 0) * 0.2;
  const seconds = words / rate + sentencePauses + commaPauses;
  return Math.max(1, Math.ceil(seconds * 10) / 10);
}

/** Splits on sentence boundaries, keeping the punctuation. */
export function splitSentences(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?؟…])\s+/))
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** Greedy word split for a sentence longer than one clip. */
function splitByWords(sentence: string, capSeconds: number): string[] {
  const words = sentence.split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current.length > 0 ? `${current} ${word}` : word;
    if (current.length > 0 && estimateSpeechSeconds(candidate) > capSeconds) {
      chunks.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export interface PlanVoiceClipsOptions {
  capSeconds?: VoiceClipSeconds | number;
  /** Total seconds still available for this reply. */
  maxTotalSeconds?: number;
}

/**
 * Packs the text into the fewest clips under the cap, without crossing the
 * remaining allowance. Returns [] when nothing can be spoken.
 */
export function planVoiceClips(
  text: string,
  options: PlanVoiceClipsOptions = {},
): VoiceClipPlan[] {
  const capSeconds = normalizeClipSeconds(options.capSeconds);
  const maxTotal = Math.max(
    0,
    Math.min(
      options.maxTotalSeconds ?? VOICE_REPLY_LIMITS.totalSeconds,
      VOICE_REPLY_LIMITS.totalSeconds,
    ),
  );
  if (maxTotal < VOICE_REPLY_LIMITS.minClipSeconds) return [];

  const units = splitSentences(text).flatMap((sentence) =>
    estimateSpeechSeconds(sentence) <= capSeconds
      ? [sentence]
      : splitByWords(sentence, capSeconds),
  );

  const packed: VoiceClipPlan[] = [];
  let current = "";
  const flush = (): void => {
    if (current.length === 0) return;
    packed.push({
      text: current,
      estimatedSeconds: estimateSpeechSeconds(current),
      maxSeconds: capSeconds,
    });
    current = "";
  };

  for (const unit of units) {
    const candidate = current.length > 0 ? `${current} ${unit}` : unit;
    if (current.length === 0 || estimateSpeechSeconds(candidate) <= capSeconds) {
      current = candidate;
    } else {
      flush();
      current = unit;
    }
  }
  flush();

  const clips: VoiceClipPlan[] = [];
  let total = 0;
  for (const clip of packed) {
    if (total + clip.estimatedSeconds > maxTotal) break;
    clips.push(clip);
    total += clip.estimatedSeconds;
  }
  return clips;
}

/** Pure settlement: refund the reservation minus what was really produced. */
export function settleVoiceBudget(
  budget: VoiceBudget,
  reservedSeconds: number,
  actualSeconds: number,
): VoiceBudget {
  const reserved = clamp(reservedSeconds, 0, budget.remainingSeconds);
  const actual = clamp(actualSeconds, 0, reserved);
  return voiceBudget(budget.totalSeconds, budget.usedSeconds + actual);
}
