/**
 * Short "I'm on it" acknowledgements for long work.
 *
 * The same sentence on every request makes the assistant feel like a machine
 * and wears down trust, so the phrase is picked from a pool and never repeats
 * back-to-back for the same phone in this process.
 */

export const WORKING_ACK_PHRASES = [
  "باهي، الطلب هذا ياخذ شوية وقت… استنى معايا و نرجعلك بالنتيجة 🙏",
  "خليلي شوية وقت، تو نرجعلك بالنتيجة.",
  "هاذي بالذات لازمني نركز معاها شوية، ارجعلك.",
  "باش نرجعلك و مانيش باش نبطى عليك.",
  "لحظة، قاعد نخدم عليها.",
  "دقيقة و نرجعلك.",
  "قاعد نخدم عليها، ما ننساكش.",
] as const;

const lastIndexByPhone = new Map<string, number>();

function hash(seed: string): number {
  let value = 0;
  for (const char of seed) value = (value * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return value;
}

/**
 * Picks an acknowledgement from the pool. With a phone, the same phrase is
 * never sent twice in a row to that user.
 */
export function pickWorkingAck(seed: string, phone?: string): string {
  const count = WORKING_ACK_PHRASES.length;
  let index = hash(seed) % count;
  if (phone) {
    const last = lastIndexByPhone.get(phone);
    if (last !== undefined && index === last) index = (index + 1) % count;
    lastIndexByPhone.set(phone, index);
  }
  return WORKING_ACK_PHRASES[index] ?? WORKING_ACK_PHRASES[0];
}

/** Test helper only. */
export function resetWorkingAckForTests(): void {
  lastIndexByPhone.clear();
}
