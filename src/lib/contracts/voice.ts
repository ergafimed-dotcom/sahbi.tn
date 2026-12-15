/**
 * On-demand voice reply contract.
 *
 * Voice is never automatic: the user must ask for it explicitly. Every
 * account gets 120 seconds in total; the reply is cut into short clips
 * (5/15/25 s maximum) and only the seconds actually produced are charged.
 * The remaining balance is stored server-side, never trusted from the client.
 */

export const VOICE_REPLY_LIMITS = {
  /** Lifetime allowance per user. */
  totalSeconds: 120,
  /** A single clip can never exceed this, even if a provider returns more. */
  maxClipSeconds: 25,
  /** The only clip caps the planner accepts. */
  allowedClipSeconds: [5, 15, 25] as const,
  defaultClipSeconds: 15,
  /** Below this there is no point starting a synthesis. */
  minClipSeconds: 3,
  /** Arabic TTS pace measured on WhatsApp-style replies. */
  wordsPerSecond: 2.4,
} as const;

export type VoiceClipSeconds = (typeof VOICE_REPLY_LIMITS.allowedClipSeconds)[number];

export type VoiceSynthesisProvider = "azure" | "edge";

export interface VoiceBudget {
  totalSeconds: number;
  usedSeconds: number;
  remainingSeconds: number;
}

export interface VoiceClipPlan {
  text: string;
  /** Estimated duration, used to reserve budget before synthesis. */
  estimatedSeconds: number;
  /** Hard cap for this clip. */
  maxSeconds: number;
}

export interface VoiceClip extends Omit<VoiceClipPlan, "maxSeconds"> {
  bytes: Uint8Array;
  mimeType: string;
  provider: VoiceSynthesisProvider;
  voice: string;
  /** Measured from the audio when possible, otherwise the estimate. */
  seconds: number;
}

export interface VoiceReplyResult {
  clips: VoiceClip[];
  /** Actual seconds consumed (settled against the reservation). */
  spentSeconds: number;
  budget: VoiceBudget;
  provider: VoiceSynthesisProvider;
}
