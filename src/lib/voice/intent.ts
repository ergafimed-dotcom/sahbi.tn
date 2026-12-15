/**
 * Explicit voice-reply detection.
 *
 * Voice is opt-in: a general mention of an audio message must never trigger
 * synthesis. A request needs a target («بصوتك»، «رسالة صوتية»، «vocal») plus
 * a request cue (imperative verb or a stated wish), or be a very short
 * standalone instruction. Negations always win.
 */

import { VOICE_REPLY_LIMITS, type VoiceClipSeconds } from "@/lib/contracts/voice";

import { normalizeClipSeconds } from "./plan";

const REQUEST_TARGET =
  /(?:بصوتك|بصوتك\s*انت|بالصوت|بصوت|صوتك|رسالة\s*صوتية|رسالة\s*بالصوت|فويس|voice\s*(?:note|reply|message)|vocal|en\s*voix|audio\s*reply|par\s*voix)/i;

const REQUEST_CUE =
  /(?:جاوبني|جاوب|أجبني|اجبني|ردّ|ردلي|رد\s*عليا|بعثلي|ابعتلي|ابعثلي|اعطيني|عطيني|قولي|قولها|حكيلي|نحب|تحب|تنجم|ممكن|خلي|خليك|استعمل|استعملها|réponds|répond|répondez|peux-tu|je\s*veux|please|reply|send\s*me)/i;

/** A mention of an inbound/previous audio, not a request for a voice answer. */
const MENTION_ONLY =
  /(?:سمعت|وصلني|وصلت|بعثتلك|صوتيتك|الرسالة\s*الصوتية|الفويس|audio\s*message|voice\s*message|voice\s*note\s*from)/i;

const DISABLE =
  /(?:ما\s*تجاوبنيش|ما\s*جاوبنيش|ما\s*تحبش|ما\s*نيش\s*نحب|بلا|بلاش|من\s*غير|موش|مش|لا)\s*(?:[^\n]{0,18})?(?:بالصوت|بصوت|صوت|فويس|vocal|voice)/i;

const EXPLICIT_SECONDS = /(\d{1,2})\s*(?:ثانية|ثواني|ثوان|sec\b|secondes?\b|s\b)/i;

export interface VoiceReplyIntent {
  /** The user explicitly asked for a spoken answer. */
  requested: boolean;
  /** The user explicitly asked to stop voice answers. */
  disabled: boolean;
  /** Clip cap requested (5/15/25), default 15. */
  clipSeconds: VoiceClipSeconds;
}

function clipSecondsFrom(text: string): VoiceClipSeconds {
  const explicit = EXPLICIT_SECONDS.exec(text);
  if (explicit) {
    const value = Number(explicit[1]);
    if (Number.isFinite(value) && value > 0) return normalizeClipSeconds(value);
  }
  if (/(?:قصير|قصيرة|court|short)/i.test(text)) return 5;
  if (/(?:متوسط|متوسطة|moyen|medium)/i.test(text)) return 15;
  if (/(?:طويل|طويلة|long)/i.test(text)) return 25;
  return VOICE_REPLY_LIMITS.defaultClipSeconds;
}

export function parseVoiceReplyIntent(
  text: string,
  defaultClipSeconds: VoiceClipSeconds = VOICE_REPLY_LIMITS.defaultClipSeconds,
): VoiceReplyIntent {
  const message = text.trim();
  const clipSeconds = message.length > 0 ? clipSecondsFrom(message) : defaultClipSeconds;
  const disabled = message.length > 0 && DISABLE.test(message);
  if (message.length === 0 || disabled) {
    return { requested: false, disabled, clipSeconds };
  }

  const target = REQUEST_TARGET.test(message);
  if (!target) return { requested: false, disabled: false, clipSeconds };

  const hasCue = REQUEST_CUE.test(message);
  const mentionOnly = MENTION_ONLY.test(message);
  const shortStandalone = message.split(/\s+/).filter(Boolean).length <= 4;
  const requested = (hasCue && !mentionOnly) || (shortStandalone && !mentionOnly);

  return { requested, disabled: false, clipSeconds };
}
