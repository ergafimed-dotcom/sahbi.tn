/**
 * Deterministic reminder requests: detects "فكرني بعد 5 دقائق" style
 * messages and resolves their due time without any model call.
 *
 * Clock times are interpreted in Africa/Tunis, whatever the server
 * timezone (Vercel runs in UTC). The parser is intentionally conservative:
 * it only runs when the text carries a reminder intent, so ordinary chat is
 * never captured.
 */

import { zonedParts, zonedTimeToUtc } from "@/lib/date";

export const DEFAULT_REMINDER_TITLE = "تذكير";

export interface ReminderRequest {
  /** Subject to remind about; DEFAULT_REMINDER_TITLE when none was given. */
  title: string;
  /** Resolved due time, or null when a reminder was asked without a time. */
  dueAt: Date | null;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Wake-up / alarm words: «réveil», «réveiller», «alarme», «منبه». */
const WAKE_ALARM = /\br[ée]veil|\balarme?s?\b|منبه/i;
/** Imperative intent ("فكرني", "rappel", "remind me", "réveille-moi"...). */
const INTENT = /(ت?فكرني|ت?ذكرني|\brappel(?:le)?\b|\bremind|\br[ée]veill(?:e|es|er|ez|ons|ent)(?:[-\s]moi)?\b|\balarme[sz]?[-\s]moi\b)/i;
/** Noun form: only treated as a request when a time is present too. */
const NOUN_INTENT = /(?:تذكير|\br[ée]veil\b|\balarme?s?\b|(?:ال)?منبه)/i;

const RELATIVE =
  /(?:بعد|في|\bdans\b|\bin\b)?\s*(\d{1,3})\s*(دقيقة|دقائق|دقايق|minutes?|mins?|min|ساعة|ساعات|سوايع|heures?|heure|heu|يوم|أيام|ايام|jours?|jour|days?|day)/i;
const RELATIVE_WORD =
  /(?:بعد|في|\bdans\b|\bin\b)\s*(نص ساعة|ساعة|دقيقة|يوم|une heure|un jour|une minute)/i;

const CLOCK_KEYWORD = /(?:الساعة|السة)\s*(\d{1,2})(?:\s*[:.h]\s*(\d{2}))?/i;
const CLOCK_COLON = /(\d{1,2})\s*[:h]\s*(\d{2})/i;
const CLOCK_HEURE = /(\d{1,2})\s*heures?/i;
/** Bare French hour: "à 9h", "9 h", "9h30" (without the word "heures"). */
const CLOCK_FRENCH_HOUR = /\b(\d{1,2})\s*h(?:\s*(\d{2}))?\b/i;

const TOMORROW = /(غدوة|غدا|بكرة|\bdemain\b|\btomorrow\b)/i;
const TODAY = /(اليوم|\baujourd'hui\b|\btoday\b)/i;

/** Arabic-Indic digits to ASCII, tashkeel/tatweel removed, spaces collapsed. */
function normalize(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/\u0640/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function unitMs(unit: string): number {
  const value = unit.toLowerCase();
  if (/دق|min/.test(value)) return MINUTE;
  if (/ساع|سوايع|heure|heu/.test(value)) return HOUR;
  return DAY;
}

function wordMs(word: string): number {
  const value = word.toLowerCase();
  if (/نص ساعة/.test(value)) return 30 * MINUTE;
  if (/ساعة|heure/.test(value)) return HOUR;
  if (/دقيقة|minute/.test(value)) return MINUTE;
  return DAY;
}

type DayWord = "today" | "tomorrow" | null;

function resolveClock(hour: number, minute: number, day: DayWord, now: Date): Date | null {
  if (hour > 23 || minute > 59) return null;
  const today = zonedParts(now);
  const base = new Date(Date.UTC(today.year, today.month - 1, today.day));
  if (day === "tomorrow") base.setUTCDate(base.getUTCDate() + 1);
  const at = (date: Date): Date =>
    zonedTimeToUtc({
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour,
      minute,
    });
  let due = at(base);
  // No explicit day: the next occurrence of that time.
  if (day === null && due.getTime() <= now.getTime()) {
    base.setUTCDate(base.getUTCDate() + 1);
    due = at(base);
  }
  return due;
}

/** Removes intent/time words so only the subject of the reminder remains. */
function extractTitle(text: string): string {
  const title = text
    .replace(
      /\b(?:n['’]oublie[zr]?\s+pas\s+de\s+)?(?:me\s+)?r[ée]veill?(?:e|es|er|ez|ons|ent)?(?:[-\s]moi)?\b|\b(?:avec\s+)?alarme?s?\b|(?:ال)?منبه|ت?فكرني|ت?ذكرني|تذكير|تنجم(?:ي)?|\brappel(?:le)?\b|\bremind(?:\s+me)?\b/gi,
      " ",
    )
    .replace(RELATIVE, " ")
    .replace(RELATIVE_WORD, " ")
    .replace(/[àa](?=\s*\d)/gi, " ")
    .replace(CLOCK_KEYWORD, " ")
    .replace(CLOCK_COLON, " ")
    .replace(CLOCK_HEURE, " ")
    .replace(CLOCK_FRENCH_HOUR, " ")
    .replace(TOMORROW, " ")
    .replace(TODAY, " ")
    .replace(/(?:اخرى|أخرى|اخر|آخر|\bencore\b|\bautre\b|\bplus\b)/gi, " ")
    .replace(/^(?:من فضلك|svp|please|يا|باهي|بخصوص|ب\s)\s*/i, " ")
    .replace(/[؟?!.,،;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return title.length > 0 ? title.slice(0, 120) : DEFAULT_REMINDER_TITLE;
}

/** True when the message asks for a wake-up/alarm (still a WhatsApp text). */
export function wantsWakeAlarm(text: string): boolean {
  return WAKE_ALARM.test(normalize(text));
}

/**
 * Returns the reminder request in `text`, or null when the message is not
 * one. `dueAt` is null when the user asked for a reminder but gave no time
 * (the caller should ask for it).
 */
export function parseReminderRequest(text: string, now: Date = new Date()): ReminderRequest | null {
  const normalized = normalize(text);
  const hasTime =
    RELATIVE.test(normalized) ||
    RELATIVE_WORD.test(normalized) ||
    CLOCK_KEYWORD.test(normalized) ||
    CLOCK_COLON.test(normalized) ||
    CLOCK_HEURE.test(normalized) ||
    CLOCK_FRENCH_HOUR.test(normalized);

  if (!INTENT.test(normalized) && !(NOUN_INTENT.test(normalized) && hasTime)) {
    return null;
  }

  const title = extractTitle(normalized);

  const relative = RELATIVE.exec(normalized);
  if (relative) {
    const amount = Number(relative[1]);
    return { title, dueAt: new Date(now.getTime() + amount * unitMs(relative[2] ?? "")) };
  }

  const relativeWord = RELATIVE_WORD.exec(normalized);
  if (relativeWord) {
    return { title, dueAt: new Date(now.getTime() + wordMs(relativeWord[1] ?? "")) };
  }

  const day: DayWord = TOMORROW.test(normalized)
    ? "tomorrow"
    : TODAY.test(normalized)
      ? "today"
      : null;
  const clock =
    CLOCK_KEYWORD.exec(normalized) ??
    CLOCK_COLON.exec(normalized) ??
    CLOCK_HEURE.exec(normalized) ??
    CLOCK_FRENCH_HOUR.exec(normalized);
  if (clock) {
    return {
      title,
      dueAt: resolveClock(Number(clock[1]), Number(clock[2] ?? 0), day, now),
    };
  }

  return { title, dueAt: null };
}

/** Short human form used in the confirmation reply: "10/12 الساعة 13:45". */
export function formatReminderTime(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  const p = zonedParts(date);
  return `${pad(p.day)}/${pad(p.month)} الساعة ${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * A day was named («فكرني غدوة»، «rappel demain») but no hour: the caller
 * asks for the exact time instead of silently picking one. Null when no day
 * is named, or when a clock/relative time is already present.
 */
export function missingClockHint(text: string): "today" | "tomorrow" | null {
  const normalized = normalize(text);
  const hasTime =
    RELATIVE.test(normalized) ||
    RELATIVE_WORD.test(normalized) ||
    CLOCK_KEYWORD.test(normalized) ||
    CLOCK_COLON.test(normalized) ||
    CLOCK_HEURE.test(normalized) ||
    CLOCK_FRENCH_HOUR.test(normalized);
  if (hasTime) return null;
  if (TOMORROW.test(normalized)) return "tomorrow";
  if (TODAY.test(normalized)) return "today";
  return null;
}
