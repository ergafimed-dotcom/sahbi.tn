/**
 * Recurrence engine for recurring reminders and routines.
 *
 * A rule is stored as plain JSON on `recurring_tasks.rule` and every
 * occurrence is a durable `scheduled_jobs` row (`recurring_reminder`) so it
 * inherits the existing claim/retry/backoff loop. All wall-clock schedules
 * are interpreted in Africa/Tunis regardless of the server timezone.
 */

import { DEFAULT_TIMEZONE, zonedParts, zonedTimeToUtc } from "@/lib/date";

import {
  nextPrayerOccurrence,
  PRAYER_LABELS,
  PRAYER_NAMES,
  resolveCity,
  type PrayerName,
} from "./prayer-times";

export const MIN_RECURRENCE_MINUTES = 5;
export const MAX_RECURRENCE_MINUTES = 7 * 24 * 60;

export interface DailyTime {
  hour: number;
  minute: number;
}

export type RecurrenceRule =
  | { type: "interval"; minutes: number; anchor?: string }
  | { type: "daily"; hour: number; minute: number; everyDays?: number; anchorDate?: string }
  | {
      type: "weekly";
      weekdays: number[];
      hour: number;
      minute: number;
      everyWeeks?: number;
      anchorDate?: string;
    }
  | { type: "daily_times"; times: DailyTime[] }
  | { type: "prayer"; city?: string; prayers?: PrayerName[] };

export const WEEKDAY_LABELS = [
  "الأحد",
  "الاثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
] as const;

function isHour(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 23;
}

function isMinute(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 59;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = typeof value === "string" ? Number(value) : value;
  if (typeof numeric !== "number" || !Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
}

function validDateString(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  return Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? undefined : value;
}

function isPrayerName(value: unknown): value is PrayerName {
  return typeof value === "string" && (PRAYER_NAMES as readonly string[]).includes(value);
}

/**
 * Validates and normalizes an untrusted rule (MCP arguments, stored JSON).
 * Throws a plain Error with a short reason when the rule is unusable.
 */
export function normalizeRecurrenceRule(input: unknown): RecurrenceRule {
  if (typeof input !== "object" || input === null) {
    throw new Error("recurrence doit être un objet.");
  }
  const raw = input as Record<string, unknown>;
  const type = raw.type;

  if (type === "interval") {
    const numericMinutes = typeof raw.minutes === "string" ? Number(raw.minutes) : raw.minutes;
    if (typeof numericMinutes !== "number" || !Number.isFinite(numericMinutes)) {
      throw new Error("recurrence.minutes est requis.");
    }
    const minutes = Math.min(
      MAX_RECURRENCE_MINUTES,
      Math.max(MIN_RECURRENCE_MINUTES, Math.round(numericMinutes)),
    );
    const anchor =
      typeof raw.anchor === "string" && !Number.isNaN(Date.parse(raw.anchor))
        ? new Date(raw.anchor).toISOString()
        : undefined;
    return { type: "interval", minutes, ...(anchor ? { anchor } : {}) };
  }

  if (type === "daily") {
    const minute = raw.minute ?? 0;
    if (!isHour(raw.hour) || !isMinute(minute)) {
      throw new Error("recurrence.hour/minute invalide.");
    }
    const everyDays = clampInt(raw.everyDays, 1, 365, 1);
    const anchorDate = validDateString(raw.anchorDate);
    return {
      type: "daily",
      hour: raw.hour,
      minute,
      everyDays,
      ...(anchorDate ? { anchorDate } : {}),
    };
  }

  if (type === "weekly") {
    const minute = raw.minute ?? 0;
    if (!isHour(raw.hour) || !isMinute(minute)) {
      throw new Error("recurrence.hour/minute invalide.");
    }
    const rawDays = Array.isArray(raw.weekdays) ? raw.weekdays : [];
    const weekdays = [
      ...new Set(
        rawDays
          .map((value) => (typeof value === "string" ? Number(value) : value))
          .filter(
            (value): value is number =>
              typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 6,
          ),
      ),
    ].sort((a, b) => a - b);
    if (weekdays.length === 0) throw new Error("recurrence.weekdays est requis.");
    const everyWeeks = clampInt(raw.everyWeeks, 1, 52, 1);
    const anchorDate = validDateString(raw.anchorDate);
    return {
      type: "weekly",
      weekdays,
      hour: raw.hour,
      minute,
      everyWeeks,
      ...(anchorDate ? { anchorDate } : {}),
    };
  }

  if (type === "daily_times") {
    const rawTimes = Array.isArray(raw.times) ? raw.times : [];
    const times = rawTimes
      .map((entry) => {
        if (typeof entry !== "object" || entry === null) return null;
        const item = entry as Record<string, unknown>;
        const hour = typeof item.hour === "string" ? Number(item.hour) : item.hour;
        const minute = typeof item.minute === "string" ? Number(item.minute) : (item.minute ?? 0);
        if (!isHour(hour) || !isMinute(minute)) return null;
        return { hour, minute };
      })
      .filter((entry): entry is DailyTime => entry !== null)
      .sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));
    const unique: DailyTime[] = [];
    for (const time of times) {
      const key = time.hour * 60 + time.minute;
      if (unique.length === 0 || unique[unique.length - 1]!.hour * 60 + unique[unique.length - 1]!.minute !== key) {
        unique.push(time);
      }
    }
    if (unique.length === 0) throw new Error("recurrence.times est requis.");
    return { type: "daily_times", times: unique.slice(0, 24) };
  }

  if (type === "prayer") {
    const rawPrayers = Array.isArray(raw.prayers) ? raw.prayers : [];
    const prayers = [
      ...new Set(rawPrayers.filter(isPrayerName)),
    ].filter((prayer): prayer is PrayerName => PRAYER_NAMES.includes(prayer));
    const cityLabel = typeof raw.city === "string" ? raw.city.trim() : "";
    return {
      type: "prayer",
      ...(cityLabel ? { city: resolveCity(cityLabel).key } : {}),
      ...(prayers.length > 0 && prayers.length < PRAYER_NAMES.length ? { prayers } : {}),
    };
  }

  throw new Error("recurrence.type invalide (interval, daily, weekly, daily_times, prayer).");
}

function localDateKey(date: Date, timeZone: string): string {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

function parseDateKey(key: string): number {
  const [year, month, day] = key.split("-").map(Number);
  return Date.UTC(year!, month! - 1, day!);
}

function localDateWithOffset(base: Date, timeZone: string, offsetDays: number): {
  year: number;
  month: number;
  day: number;
} {
  const p = zonedParts(base, timeZone);
  const moved = new Date(Date.UTC(p.year, p.month - 1, p.day + offsetDays));
  return {
    year: moved.getUTCFullYear(),
    month: moved.getUTCMonth() + 1,
    day: moved.getUTCDate(),
  };
}

function localClock(date: { year: number; month: number; day: number }, hour: number, minute: number, timeZone: string): Date {
  return zonedTimeToUtc({ ...date, hour, minute }, timeZone);
}

/**
 * Stamps the phase anchors at creation time so "every 3 days" keeps its day
 * and an interval keeps a stable base instead of drifting from each tick.
 */
export function prepareRuleForCreation(
  rule: RecurrenceRule,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): RecurrenceRule {
  if (rule.type === "interval") {
    return { ...rule, anchor: rule.anchor ?? now.toISOString() };
  }
  if (rule.type === "daily" && (rule.everyDays ?? 1) > 1 && !rule.anchorDate) {
    return { ...rule, anchorDate: localDateKey(now, timeZone) };
  }
  if (rule.type === "weekly" && (rule.everyWeeks ?? 1) > 1 && !rule.anchorDate) {
    return { ...rule, anchorDate: localDateKey(now, timeZone) };
  }
  return rule;
}

export interface NextOccurrenceDetail {
  at: Date;
  /** Prayer name when the rule is a prayer schedule. */
  prayer?: PrayerName;
  /** Short human label of this occurrence (the prayer name). */
  label?: string;
}

/** First occurrence strictly after `after`, with optional occurrence label. */
export function nextOccurrenceDetail(
  rule: RecurrenceRule,
  after: Date,
  timeZone: string = DEFAULT_TIMEZONE,
): NextOccurrenceDetail {
  const afterMs = after.getTime();

  if (rule.type === "interval") {
    const step = rule.minutes * 60_000;
    const anchorMs = rule.anchor ? Date.parse(rule.anchor) : afterMs;
    const anchor = Number.isFinite(anchorMs) ? anchorMs : afterMs;
    if (afterMs < anchor) return { at: new Date(anchor) };
    const next = anchor + (Math.floor((afterMs - anchor) / step) + 1) * step;
    return { at: new Date(next) };
  }

  if (rule.type === "daily") {
    const everyDays = rule.everyDays ?? 1;
    const anchorKey = rule.anchorDate ?? localDateKey(after, timeZone);
    const anchorUtc = parseDateKey(anchorKey);
    for (let offset = 0; offset <= everyDays + 1; offset += 1) {
      const date = localDateWithOffset(after, timeZone, offset);
      const dayDiff = Math.round(
        (Date.UTC(date.year, date.month - 1, date.day) - anchorUtc) / 86_400_000,
      );
      if (dayDiff < 0 || dayDiff % everyDays !== 0) continue;
      const candidate = localClock(date, rule.hour, rule.minute, timeZone);
      if (candidate.getTime() > afterMs) return { at: candidate };
    }
    // Fallback for a corrupted anchor far in the future: next occurrence today/tomorrow.
    const tomorrow = localDateWithOffset(after, timeZone, 1);
    return { at: localClock(tomorrow, rule.hour, rule.minute, timeZone) };
  }

  if (rule.type === "weekly") {
    const everyWeeks = rule.everyWeeks ?? 1;
    const anchorUtc = parseDateKey(rule.anchorDate ?? localDateKey(after, timeZone));
    const weekdays = new Set(rule.weekdays);
    for (let offset = 0; offset <= everyWeeks * 7 + 7; offset += 1) {
      const date = localDateWithOffset(after, timeZone, offset);
      const dateUtc = Date.UTC(date.year, date.month - 1, date.day);
      const weekday = new Date(dateUtc).getUTCDay();
      if (!weekdays.has(weekday)) continue;
      const dayDiff = Math.round((dateUtc - anchorUtc) / 86_400_000);
      if (dayDiff < 0) continue;
      if (Math.floor(dayDiff / 7) % everyWeeks !== 0) continue;
      const candidate = localClock(date, rule.hour, rule.minute, timeZone);
      if (candidate.getTime() > afterMs) return { at: candidate };
    }
    const nextWeek = localDateWithOffset(after, timeZone, 7);
    return { at: localClock(nextWeek, rule.hour, rule.minute, timeZone) };
  }

  if (rule.type === "daily_times") {
    for (let offset = 0; offset <= 1; offset += 1) {
      const date = localDateWithOffset(after, timeZone, offset);
      for (const time of rule.times) {
        const candidate = localClock(date, time.hour, time.minute, timeZone);
        if (candidate.getTime() > afterMs) return { at: candidate };
      }
    }
    const next = localDateWithOffset(after, timeZone, 2);
    const first = rule.times[0]!;
    return { at: localClock(next, first.hour, first.minute, timeZone) };
  }

  // Prayer schedule: computed offline for the user's city.
  const next = nextPrayerOccurrence(
    after,
    { city: rule.city, prayers: rule.prayers },
    timeZone,
  );
  return {
    at: next.at,
    prayer: next.prayer,
    label: `${PRAYER_LABELS[next.prayer]} (${next.cityLabel})`,
  };
}

/** First occurrence strictly after `after`. */
export function nextOccurrence(
  rule: RecurrenceRule,
  after: Date,
  timeZone: string = DEFAULT_TIMEZONE,
): Date {
  return nextOccurrenceDetail(rule, after, timeZone).at;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatLocalTime(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`;
}

/** Human schedule description used in confirmations and task listings. */
export function describeRecurrence(rule: RecurrenceRule): string {
  if (rule.type === "interval") {
    const minutes = rule.minutes;
    if (minutes < 60) return `كل ${minutes} دقيقة`;
    if (minutes % 60 === 0) {
      const hours = minutes / 60;
      if (hours === 1) return "كل ساعة";
      if (hours === 2) return "كل ساعتين";
      if (hours < 24) return `كل ${hours} ساعات`;
      if (hours % 24 === 0) {
        const days = hours / 24;
        return days === 1 ? "كل يوم" : `كل ${days} أيام`;
      }
      return `كل ${hours} ساعة`;
    }
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return `كل ${hours} ساعة و${rest} دقيقة`;
  }

  if (rule.type === "daily") {
    const everyDays = rule.everyDays ?? 1;
    const clock = formatLocalTime(rule.hour, rule.minute);
    if (everyDays === 1) return `كل يوم الساعة ${clock}`;
    if (everyDays === 2) return `كل يومين الساعة ${clock}`;
    return `كل ${everyDays} أيام الساعة ${clock}`;
  }

  if (rule.type === "weekly") {
    const days = rule.weekdays.map((day) => WEEKDAY_LABELS[day] ?? "").filter(Boolean);
    const clock = formatLocalTime(rule.hour, rule.minute);
    const everyWeeks = rule.everyWeeks ?? 1;
    const prefix = everyWeeks === 1 ? "كل" : `كل ${everyWeeks} أسابيع يوم`;
    return `${prefix} ${days.join(" و")} الساعة ${clock}`;
  }

  if (rule.type === "daily_times") {
    return `كل يوم الساعة ${rule.times.map((t) => formatLocalTime(t.hour, t.minute)).join("، ")}`;
  }

  const city = resolveCity(rule.city);
  if (rule.prayers && rule.prayers.length < PRAYER_NAMES.length) {
    return `وقت صلاة ${rule.prayers.map((prayer) => PRAYER_LABELS[prayer]).join("، ")} (${city.label})`;
  }
  return `أوقات الصلاة الخمس (${city.label})`;
}
