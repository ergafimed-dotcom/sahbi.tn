/**
 * Human pacing for WhatsApp replies.
 *
 * The read receipt is immediate (the person sees the message was opened),
 * then a short pause that grows with the message length before the typing
 * indicator appears. Everything is clamped: the rhythm must never threaten
 * the response-time budget. Pure: tests inject the text and the clock.
 */

/** Pause before typing when there is no text yet (media being analysed). */
export const READ_BASE_MS = 400;
/** Extra pause per character: a longer message takes longer to "read". */
export const READ_PER_CHAR_MS = 6;
/** Hard cap for the read-before-typing pause. */
export const READ_MAX_MS = 1_500;
/** Short breath between two text batches of the same answer. */
export const CHUNK_PAUSE_MS = 350;

/** Milliseconds to wait between the read receipt and the typing indicator. */
export function readBeforeTypingMs(text: string): number {
  const length = Array.from(text.trim()).length;
  if (length === 0) return READ_BASE_MS;
  return Math.min(READ_MAX_MS, READ_BASE_MS + length * READ_PER_CHAR_MS);
}
