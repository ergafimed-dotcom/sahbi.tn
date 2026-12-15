/**
 * Turn-level signal capture.
 *
 * Called after a reply has been delivered (inside the webhook background
 * work), never before: a slow database must not delay an answer. Each draft is
 * stored independently so one rejected signal cannot drop the others.
 */

import { learningEnabled } from "./enabled";
import { detectTurnSignals } from "./extract";
import { createSupabaseLearningStore, type LearningStore } from "./store";

export interface TurnLearningInput {
  userId: string;
  messageId?: string;
  /** Clean inbound text of this turn. */
  text: string;
  /** Previous turns, oldest first (the current inbound is not included). */
  history: readonly { role: "user" | "model"; text: string }[];
  /** Tools that returned an error during this turn. */
  toolErrors?: readonly string[];
}

export interface CaptureOptions {
  store?: LearningStore;
  enabled?: boolean;
}

/** Stores every detected signal, best effort. Returns how many were stored. */
export async function captureTurnSignals(
  input: TurnLearningInput,
  options: CaptureOptions = {},
): Promise<number> {
  const enabled = options.enabled ?? learningEnabled();
  if (!enabled) return 0;

  const text = input.text.trim();
  if (text.length === 0) return 0;

  const previousUser = [...input.history].reverse().find((turn) => turn.role === "user")?.text;
  const drafts = detectTurnSignals({
    text,
    previousUserText: previousUser ?? null,
    toolErrors: input.toolErrors ?? [],
  });
  if (drafts.length === 0) return 0;

  const store = options.store ?? createSupabaseLearningStore();
  let stored = 0;
  for (const draft of drafts) {
    try {
      await store.addSignal(input.userId, draft, {
        ...(input.messageId ? { messageId: input.messageId } : {}),
      });
      stored += 1;
    } catch {
      // One rejected signal never blocks the rest of the turn.
    }
  }
  return stored;
}
