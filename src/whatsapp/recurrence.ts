/**
 * Deterministic recurring reminder/routine parser.
 *
 * Understands Tunisian derja, French and English:
 *   «فكرني كل يوم الساعة 10 بقراءة كتاب»
 *   «ذكرني كل 3 أيام الساعة 9 نمشي للمكتبة»
 *   «نبهني وقت الصلاة» / «فكرني كل أذان في صفاقس»
 *   «فكرني كل جمعة الساعة 8»
 *   «فكرني كل 10 دقائق»
 *
 * Pure (no I/O) and unit-tested; the WhatsApp fast path calls it before the
 * one-off reminder parser so "فكرني كل يوم..." never becomes a single job.
 */

import { DEFAULT_TIMEZONE } from "@/lib/date";

import {
  describeRecurrence,
  MIN_RECURRENCE_MINUTES,
  nextOccurrence,
  normalizeRecurrenceRule,
  prepareRuleForCreation,
  WEEKDAY_LABELS,
  type DailyTime,
  type RecurrenceRule,
} from "@/jobs/recurrence";
import {
  findCityInText,
  PRAYER_NAMES,
  type PrayerName,
} from "@/jobs/prayer-times";
import { DEFAULT_REMINDER_TITLE } from "./reminders";

export type RecurrenceRequest =
  | {
      kind: "schedule";
      title: string;
      rule: RecurrenceRule;
      firstRunAt: Date;
      description: string;
    }
  | { kind: "needs_time"; title: string; repeatLabel: string };

function normalize(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/\u0640/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const INTENT =
  /(?:ت?فكرني|فكرني|ت?ذكرني|ذكرني|ت?نبهني|نبهني|نبّهني|تذكير|روتين|نظمة|نظملي|\brappel(?:e|le|er)?\b|\bremind(?:\s+me)?\b|\broutine\b|\bplanifi\w*\b)/i;

const RECURRENCE_MARKER = /(?:كل|every|chaque|tous\s+les|toutes\s+les)/i;

const WEEKDAY_PATTERNS: Array<{ day: number; pattern: RegExp }> = [
  { day: 0, pattern: /(?:ال)?أحد|(?:ال)?احد|\bsunday\b|\bdimanche\b/iu },
  {
    day: 1,
    pattern:
      /(?:ال)?اثنين|(?:ال)?إثنين|(?:ال)?اتنين|\bmonday\b|\blundi\b/iu,
  },
  { day: 2, pattern: /(?:ال)?ثلاثاء|(?:ال)?ثلاثا|\btuesday\b|\bmardi\b/iu },
  { day: 3, pattern: /(?:ال)?أربعاء|(?:ال)?اربعاء|\bwednesday\b|\bmercredi\b/iu },
  { day: 4, pattern: /(?:ال)?خميس|\bthursday\b|\bjeudi\b/iu },
  { day: 5, pattern: /(?:ال)?جمعة|\bfriday\b|\bvendredi\b/iu },
  { day: 6, pattern: /(?:ال)?سبت|\bsaturday\b|\bsamedi\b/iu },
];

const DAY_WORD:
  | "sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday"
  | "weekday" = "weekday";
export type DayWord = typeof DAY_WORD;

// Re-exported shape guard for tests that want a typed constant.
export const WEEKDAY_COUNT = WEEKDAY_PATTERNS.length;

const NUMBER_WORDS: Record<string, number> = {
  نص: 0.5,
  نصف: 0.5,
  half: 0.5,
  واحد: 1,
  واحدة: 1,
  وحدة: 1,
  one: 1,
  un: 1,
  une: 1,
  اثنين: 2,
  اثنان: 2,
  جوج: 2,
  زوز: 2,
  زوج: 2,
  two: 2,
  deux: 2,
  ثلاثة: 3,
  ثلاثة_: 3,
  ثلاث: 3,
  تلاتة: 3,
  تلاثة: 3,
  three: 3,
  trois: 3,
  أربعة: 4,
  اربعة: 4,
  اربع: 4,
  four: 4,
  quatre: 4,
  خمسة: 5,
  خمس: 5,
  five: 5,
  cinq: 5,
  ستة: 6,
  ست: 6,
  six: 6,
  سبعة: 7,
  سبع: 7,
  seven: 7,
  sept: 7,
  ثمانية: 8,
  ثمان: 8,
  eight: 8,
  huit: 8,
  تسعة: 9,
  تسع: 9,
  nine: 9,
  neuf: 9,
  عشرة: 10,
  عشر: 10,
  ten: 10,
  dix: 10,
  أحدعشر: 11,
  احدعشر: 11,
  اثناعشر: 12,
  اثناعشر_: 12,
};

function parseNumberToken(token: string | undefined): number | null {
  if (!token) return null;
  const cleaned = token.trim().toLowerCase();
  if (cleaned === "") return null;
  if (/^\d+(?:[.,]\d+)?$/.test(cleaned)) return Number(cleaned.replace(",", "."));
  const word = NUMBER_WORDS[cleaned] ?? NUMBER_WORDS[cleaned.replace(/ة$/, "ه")];
  return typeof word === "number" ? word : null;
}

/** Extracts every explicit clock time in the message, sorted and deduped. */
export function extractClockTimes(text: string): DailyTime[] {
  const found = new Map<number, DailyTime>();
  const add = (hourRaw: string | undefined, minuteRaw?: string): void => {
    if (!hourRaw) return;
    const hour = Number(hourRaw);
    const minute = minuteRaw !== undefined && minuteRaw !== "" ? Number(minuteRaw) : 0;
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return;
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return;
    const key = hour * 60 + minute;
    if (!found.has(key)) found.set(key, { hour, minute });
  };

  // «الساعة 8 و 12 و 18» / "at 8, 12 and 18"
  const listRegex =
    /(?:الساعة|السة|\bat\b|à)\s+(\d{1,2}(?:\s*[:h.]\s*\d{2})?\s*(?:(?:و|,|،|\/|\bet\b|\band\b)\s*\d{1,2}(?:\s*[:h.]\s*\d{2})?\s*)+)/gi;
  for (const match of text.matchAll(listRegex)) {
    for (const token of (match[1] ?? "").matchAll(/(\d{1,2})(?:\s*[:h.]\s*(\d{2}))?/g)) {
      add(token[1], token[2]);
    }
  }

  for (const match of text.matchAll(
    /(?:الساعة|السة)\s*(\d{1,2})(?:\s*[:h.]\s*(\d{2}))?/gi,
  )) {
    add(match[1], match[2]);
  }
  for (const match of text.matchAll(/(?<![\d:])(\d{1,2})\s*[:]\s*(\d{2})(?!\d)/g)) {
    add(match[1], match[2]);
  }
  for (const match of text.matchAll(/(?<![\d:])(\d{1,2})\s*(?:heures?|hrs?|h)\s*(\d{2})?(?!\d)/gi)) {
    add(match[1], match[2]);
  }
  for (const match of text.matchAll(/\b(?:at|à)\s+(\d{1,2})(?:\s*[:h]\s*(\d{2}))?(?!\d)/gi)) {
    add(match[1], match[2]);
  }

  return [...found.values()].sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));
}

interface RepeatMatch {
  kind: "minutes" | "hours" | "days" | "weeks";
  amount: number;
  raw: string;
}

export function extractRepeat(text: string): RepeatMatch | null {
  if (/(?:كل|every|chaque|toutes\s+les)\s*(?:ساعة|ساعه|heure|hour)\s*(?:و|et|and)\s*(?:نص|نصف|half|demie?)/i.test(text)) {
    return { kind: "hours", amount: 1.5, raw: "كل ساعة ونص" };
  }

  const regex =
    /(?:كل|every|chaque|toutes?\s+les)\s+(?:([a-z\u0600-\u06FF]+|\d{1,3})\s+)?(دقيقة|دقائق|دقايق|دق|دقيقتين|minutes?|mins?|min|ساعة|ساعات|سوايع|ساعه|ساعتين|heures?|heure|hours?|hrs?|h|أيام|ايام|يوم|يومين|jours?|jour|days?|أسبوع|اسبوع|أسابيع|أسبوعين|اسبوعين|semaines?|semaine|weeks?|week)(?=\s|$|[،,.!؟?])/iu;
  const match = regex.exec(text);
  if (!match) return null;
  const raw = match[0];
  const numToken = match[1];
  const unit = (match[2] ?? "").toLowerCase();

  const parseAmount = (): number | null => {
    if (numToken) {
      const parsed = parseNumberToken(numToken);
      if (parsed === null) return null;
      return parsed;
    }
    return 1;
  };
  let amount = parseAmount();
  if (amount === null) return null;

  if (/^(?:دقيقة|دقائق|دقايق|دق|دقيقتين|minutes?|mins?|min)$/.test(unit)) {
    if (/دقيقتين/.test(unit) && !numToken) amount = 2;
    return { kind: "minutes", amount, raw };
  }
  if (/^(?:ساعة|ساعات|سوايع|ساعه|ساعتين|heures?|heure|hours?|hrs?|h)$/.test(unit)) {
    if (/ساعتين/.test(unit) && !numToken) amount = 2;
    return { kind: "hours", amount, raw };
  }
  if (/^(?:أيام|ايام|يوم|يومين|jours?|jour|days?)$/.test(unit)) {
    if (/يومين/.test(unit) && !numToken) amount = 2;
    return { kind: "days", amount, raw };
  }
  if (/^(?:أسبوع|اسبوع|أسابيع|أسبوعين|اسبوعين|semaines?|semaine|weeks?|week)$/.test(unit)) {
    if (/أسبوعين|اسبوعين/.test(unit) && !numToken) amount = 2;
    return { kind: "weeks", amount, raw };
  }
  return null;
}

function detectWeekdays(text: string): number[] {
  const days: number[] = [];
  for (const { day, pattern } of WEEKDAY_PATTERNS) {
    if (pattern.test(text)) days.push(day);
  }
  return days.sort((a, b) => a - b);
}

const PRAYER_TRIGGER =
  /(?:أوقات|مواقيت|وقت)\s*(?:ال)?صلاة|(?:ال)?صلوات\s*(?:ال)?خمس|كل\s*(?:أذان|اذان|صلاة|صلوات)|وقت\s*كل\s*صلاة|\bprayer\s*times?\b/i;
const PRAYER_NAME_PATTERN: Array<{ prayer: PrayerName; pattern: RegExp }> = [
  { prayer: "fajr", pattern: /(?:صلاة\s*)?(?:الصبح|الفجر)|\bfajr\b/i },
  { prayer: "dhuhr", pattern: /(?:صلاة\s*)?الظهر|\bdhuhr\b/i },
  { prayer: "asr", pattern: /(?:صلاة\s*)?العصر|\basr\b/i },
  { prayer: "maghrib", pattern: /(?:صلاة\s*)?المغرب|\bmaghrib\b/i },
  { prayer: "isha", pattern: /(?:صلاة\s*)?العشاء|\bisha\b/i },
];

function detectPrayers(text: string): PrayerName[] {
  return PRAYER_NAME_PATTERN.filter(({ pattern }) => pattern.test(text)).map(
    ({ prayer }) => prayer,
  );
}

const DAILY_WORD = /(?:كل\s*يوم|كل\s*نهار|يومي[ااً]?|\bdaily\b|\bevery\s*day\b|\btous\s+les\s+jours\b|\bchaque\s+jour\b)/i;
const MORNING_DEFAULT = /(?:كل\s*صباح|\bevery\s*morning\b|\bchaque\s*matin\b)/i;
const EVENING_DEFAULT = /(?:كل\s*(?:مساء|عشية|ليلة)|\bevery\s*(?:evening|night)\b|\bchaque\s*soir\b)/i;

function extractTitle(text: string, options: { prayer: boolean; recurring: boolean }): string {
  let title = text
    .replace(
      /(?:ت?فكرني|فكرني|ت?ذكرني|ذكرني|ت?نبهني|نبهني|نبّهني|تذكير|روتين|نظمة|نظملي|\brappel(?:e|le|er)?\b|\bremind(?:\s+me)?\b|\broutine\b|\bplanifi\w*\b)/gi,
      " ",
    )
    .replace(
      /(?:كل|every|chaque|toutes?\s+les)\s+(?:[a-z\u0600-\u06FF]+\s+)?(?:دقيقة|دقائق|دقايق|دق|دقيقتين|minutes?|mins?|min|ساعة|ساعات|سوايع|ساعه|ساعتين|heures?|heure|hours?|hrs?|h|أيام|ايام|يوم|يومين|jours?|jour|days?|أسبوع|اسبوع|أسابيع|أسبوعين|اسبوعين|semaines?|semaine|weeks?|week)(?=\s|$|[،,.!؟?])/giu,
      " ",
    )
    .replace(/(?:كل|every|chaque)\s*(?:ساعة|ساعه|heure|hour)\s*(?:و|et|and)\s*(?:نص|نصف|half|demie?)/gi, " ")
    .replace(DAILY_WORD, " ")
    .replace(MORNING_DEFAULT, " ")
    .replace(EVENING_DEFAULT, " ")
    .replace(/(?:أوقات|مواقيت|وقت)\s*(?:ال)?صلاة|(?:ال)?صلوات\s*(?:ال)?خمس|كل\s*(?:أذان|اذان|صلاة|صلوات)|وقت\s*كل\s*صلاة|\bprayer\s*times?\b/gi, " ")
    .replace(/(?:5|خمس(?:ة)?)\s*(?:مرات|صلوات)\s*(?:في|فى|par|a|per)?\s*(?:ال)?(?:يوم|jour|day)/gi, " ")
    .replace(/(?:الساعة|السة|\bat\b|à)\s+\d{1,2}(?:\s*[:h.]\s*\d{2})?\s*(?:(?:و|,|،|\/|\bet\b|\band\b)\s*\d{1,2}(?:\s*[:h.]\s*\d{2})?\s*)*/gi, " ")
    .replace(/(?:الساعة|السة)\s*\d{1,2}(?:\s*[:h.]\s*\d{2})?/gi, " ")
    .replace(/(?<![\d:])\d{1,2}\s*[:]\s*\d{2}(?!\d)/g, " ")
    .replace(/(?<![\d:])\d{1,2}\s*(?:heures?|hrs?|h)\s*(?:\d{2})?(?!\d)/gi, " ")
    .replace(/\b(?:at|à)\s+\d{1,2}(?:\s*[:h]\s*\d{2})?(?!\d)/gi, " ")
    .replace(/(?:مرات|fois|times)\s*(?:في|فى|par|a|per)?\s*(?:ال)?(?:يوم|jour|day)/gi, " ");

  if (options.recurring) {
    for (const { pattern } of WEEKDAY_PATTERNS) {
      title = title.replace(new RegExp(`(?:كل\\s*(?:يوم\\s*)?)?(?:${pattern.source})`, "giu"), " ");
    }
  }
  if (options.prayer) {
    for (const { pattern } of PRAYER_NAME_PATTERN) {
      title = title.replace(new RegExp(pattern.source, "giu"), " ");
    }
  }

  title = title
    .replace(/^(?:من فضلك|svp|please|يا|باهي|بخصوص|و|باش)\s*/i, " ")
    .replace(/[؟?!.,،;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (title.length > 0) return title.slice(0, 120);
  return options.prayer ? "الصلاة" : DEFAULT_REMINDER_TITLE;
}

function schedule(
  title: string,
  rawRule: RecurrenceRule,
  now: Date,
  timeZone: string,
): RecurrenceRequest {
  const prepared = prepareRuleForCreation(normalizeRecurrenceRule(rawRule), now, timeZone);
  return {
    kind: "schedule",
    title,
    rule: prepared,
    firstRunAt: nextOccurrence(prepared, now, timeZone),
    description: describeRecurrence(prepared),
  };
}

function repeatLabelForDays(everyDays: number): string {
  if (everyDays === 1) return "كل يوم";
  if (everyDays === 2) return "كل يومين";
  return `كل ${everyDays} أيام`;
}

/**
 * Returns a recurring request when the message carries a clear recurrence
 * pattern plus an intent, otherwise null (one-off reminders stay untouched).
 */
export function parseRecurrenceRequest(
  input: string,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): RecurrenceRequest | null {
  const text = normalize(input);
  if (!INTENT.test(text)) return null;

  const clocks = extractClockTimes(text);
  const singleClock = clocks[0] ?? null;

  // 1) Prayer times ("نبهني وقت الصلاة", "فكرني كل أذان في صفاقس").
  let prayerOk = PRAYER_TRIGGER.test(text);
  const namedPrayers = detectPrayers(text);
  if (!prayerOk && /صلاة|صلاة|pri[eè]re|prayer/i.test(text)) {
    const hasDaily = DAILY_WORD.test(text) || /كل\s*(?:يوم|نهار)/.test(text);
    if (hasDaily && namedPrayers.length > 0) prayerOk = true;
  }
  if (prayerOk) {
    const city = findCityInText(text);
    const subset = namedPrayers.length > 0 && namedPrayers.length < PRAYER_NAMES.length;
    const rule: RecurrenceRule = {
      type: "prayer",
      ...(city ? { city: city.key } : {}),
      ...(subset ? { prayers: namedPrayers } : {}),
    };
    const title = extractTitle(text, { prayer: true, recurring: false });
    return schedule(title, rule, now, timeZone);
  }

  const hasMarker = RECURRENCE_MARKER.test(text);

  // 2) Weekly: repeat marker + weekday name(s).
  if (hasMarker) {
    const weekdays = detectWeekdays(text);
    if (weekdays.length > 0) {
      const title = extractTitle(text, { prayer: false, recurring: true });
      const daysLabel = weekdays.map((day) => WEEKDAY_LABELS[day] ?? "").join(" و");
      if (!singleClock) {
        return { kind: "needs_time", title, repeatLabel: `كل ${daysLabel}` };
      }
      const rule: RecurrenceRule = {
        type: "weekly",
        weekdays,
        hour: singleClock.hour,
        minute: singleClock.minute,
      };
      return schedule(title, rule, now, timeZone);
    }
  }

  // 3) Interval / N-days repeats.
  const repeat = extractRepeat(text);
  if (repeat) {
    if (repeat.kind === "minutes" || repeat.kind === "hours") {
      const minutes = Math.max(
        MIN_RECURRENCE_MINUTES,
        Math.round(repeat.amount * (repeat.kind === "hours" ? 60 : 1)),
      );
      const title = extractTitle(text, { prayer: false, recurring: false });
      return schedule(title, { type: "interval", minutes }, now, timeZone);
    }

    const everyDays = Math.max(1, Math.round(repeat.amount * (repeat.kind === "weeks" ? 7 : 1)));
    const title = extractTitle(text, { prayer: false, recurring: false });
    if (clocks.length >= 2) {
      return schedule(title, { type: "daily_times", times: clocks }, now, timeZone);
    }
    if (!singleClock) {
      return { kind: "needs_time", title, repeatLabel: repeatLabelForDays(everyDays) };
    }
    return schedule(
      title,
      { type: "daily", hour: singleClock.hour, minute: singleClock.minute, everyDays },
      now,
      timeZone,
    );
  }

  // 4) Plain daily: "كل يوم", "يوميا", "كل صباح", "every day", "chaque jour".
  const morning = MORNING_DEFAULT.test(text);
  const evening = EVENING_DEFAULT.test(text);
  if (DAILY_WORD.test(text) || morning || evening) {
    const title = extractTitle(text, { prayer: false, recurring: false });
    if (clocks.length >= 2) {
      return schedule(title, { type: "daily_times", times: clocks }, now, timeZone);
    }
    let hour = singleClock?.hour;
    const minute = singleClock?.minute ?? 0;
    if (hour === undefined && morning) hour = 8;
    if (hour === undefined && evening) hour = 20;
    if (hour === undefined) {
      return { kind: "needs_time", title, repeatLabel: "كل يوم" };
    }
    return schedule(title, { type: "daily", hour, minute, everyDays: 1 }, now, timeZone);
  }

  return null;
}
