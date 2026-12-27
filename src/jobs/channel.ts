/**
 * Reminder delivery channel markers.
 *
 * Reminders stay free on WhatsApp only inside Meta's 24-hour Service window.
 * A reminder created from Telegram (or while the user is talking on Telegram)
 * is delivered on Telegram regardless of the WhatsApp window, and the channel
 * follows the task into future recurring occurrences.
 */

export type ReminderChannel = "whatsapp" | "telegram";

/** Reads an explicit channel marker from a job payload or tool argument. */
export function normalizeReminderChannel(value: unknown): ReminderChannel | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === "telegram") return "telegram";
  if (normalized === "whatsapp" || normalized === "site") return "whatsapp";
  return undefined;
}

/** Infers the channel from a stored source label (`telegram:brain`, `whatsapp:...`). */
export function channelFromSource(source: unknown): ReminderChannel | undefined {
  if (typeof source !== "string") return undefined;
  const normalized = source.trim().toLowerCase();
  if (normalized.startsWith("telegram")) return "telegram";
  if (normalized.startsWith("whatsapp") || normalized.startsWith("site")) {
    return "whatsapp";
  }
  return undefined;
}

/** Channel stored in a scheduled job payload, when the job carries one. */
export function jobReminderChannel(payload: Record<string, unknown>): ReminderChannel | undefined {
  return normalizeReminderChannel(payload.channel);
}
