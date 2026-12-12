/**
 * Date helpers. Daily message quotas reset at midnight in Tunisia, so the
 * usage date must be computed in Africa/Tunis rather than UTC.
 */

export const DEFAULT_TIMEZONE = "Africa/Tunis";

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const existing = formatters.get(timeZone);
  if (existing) return existing;
  // en-CA renders as YYYY-MM-DD.
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  formatters.set(timeZone, formatter);
  return formatter;
}

/** Returns YYYY-MM-DD for the calendar day containing `date` in `timeZone`. */
export function getUsageDate(
  date: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  return formatterFor(timeZone).format(date);
}

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock fields of an instant in a timezone (Africa/Tunis by default). */
export function zonedParts(
  date: Date,
  timeZone: string = DEFAULT_TIMEZONE,
): ZonedParts {
  let formatter = partsFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    partsFormatters.set(timeZone, formatter);
  }
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) parts[part.type] = part.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
  };
}

/**
 * The UTC instant of a wall-clock time in a timezone. Works on any server
 * timezone (Vercel is UTC) and across DST changes by correcting the guess
 * with the real offset at that instant.
 */
export function zonedTimeToUtc(
  input: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string = DEFAULT_TIMEZONE,
): Date {
  const guess = Date.UTC(input.year, input.month - 1, input.day, input.hour, input.minute);
  const offsetAt = (ms: number): number => {
    const p = zonedParts(new Date(ms), timeZone);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - ms;
  };
  let timestamp = guess - offsetAt(guess);
  timestamp = guess - offsetAt(timestamp);
  return new Date(timestamp);
}
