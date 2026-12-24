/**
 * Prayer times for recurring "every adhan" reminders.
 *
 * Pure solar math (NOAA / Muslim World League convention, Fajr 18°, Isha 17°,
 * standard Asr), computed offline: no external API is called at schedule or
 * tick time. All wall-clock times are converted with the shared Africa/Tunis
 * helper so the server timezone never leaks into the result.
 */

import { DEFAULT_TIMEZONE, zonedParts, zonedTimeToUtc } from "@/lib/date";

export const PRAYER_NAMES = ["fajr", "dhuhr", "asr", "maghrib", "isha"] as const;
export type PrayerName = (typeof PRAYER_NAMES)[number];

export const PRAYER_LABELS: Record<PrayerName, string> = {
  fajr: "الصبح",
  dhuhr: "الظهر",
  asr: "العصر",
  maghrib: "المغرب",
  isha: "العشاء",
};

export interface CityInfo {
  key: string;
  label: string;
  latitude: number;
  longitude: number;
  aliases: string[];
}

export const TUNISIA_CITIES: readonly CityInfo[] = [
  { key: "tunis", label: "تونس", latitude: 36.8065, longitude: 10.1815, aliases: ["tunis", "تونس", "العاصمة", "تونس العاصمة"] },
  { key: "ariana", label: "أريانة", latitude: 36.8665, longitude: 10.1647, aliases: ["ariana", "أريانة", "اريانة"] },
  { key: "ben-arous", label: "بن عروس", latitude: 36.7525, longitude: 10.2319, aliases: ["ben arous", "بن عروس"] },
  { key: "manouba", label: "منوبة", latitude: 36.808, longitude: 10.0972, aliases: ["manouba", "منوبة"] },
  { key: "bizerte", label: "بنزرت", latitude: 37.2744, longitude: 9.8739, aliases: ["bizerte", "بنزرت"] },
  { key: "nabeul", label: "نابل", latitude: 36.4513, longitude: 10.7357, aliases: ["nabeul", "نابل"] },
  { key: "hammamet", label: "الحمامات", latitude: 36.4, longitude: 10.6167, aliases: ["hammamet", "الحمامات", "حمامات"] },
  { key: "sousse", label: "سوسة", latitude: 35.8256, longitude: 10.63699, aliases: ["sousse", "سوسة", "سوسه"] },
  { key: "monastir", label: "المنستير", latitude: 35.777, longitude: 10.8262, aliases: ["monastir", "المنستير", "منستير"] },
  { key: "mahdia", label: "المهدية", latitude: 35.5047, longitude: 11.0622, aliases: ["mahdia", "المهدية", "مهدية"] },
  { key: "kairouan", label: "القيروان", latitude: 35.6781, longitude: 10.0963, aliases: ["kairouan", "القيروان", "قيروان"] },
  { key: "kasserine", label: "القصرين", latitude: 35.1676, longitude: 8.8365, aliases: ["kasserine", "القصرين", "قصرين"] },
  { key: "sfax", label: "صفاقس", latitude: 34.7406, longitude: 10.7603, aliases: ["sfax", "صفاقس"] },
  { key: "gafsa", label: "قفصة", latitude: 34.425, longitude: 8.7842, aliases: ["gafsa", "قفصة", "قفصه"] },
  { key: "tozeur", label: "توزر", latitude: 33.9197, longitude: 8.1335, aliases: ["tozeur", "توزر"] },
  { key: "kebili", label: "قبلي", latitude: 33.7044, longitude: 8.969, aliases: ["kebili", "قبلي"] },
  { key: "gabes", label: "قابس", latitude: 33.8815, longitude: 10.0982, aliases: ["gabes", "قابس"] },
  { key: "medenine", label: "مدنين", latitude: 33.3549, longitude: 10.5055, aliases: ["medenine", "مدنين"] },
  { key: "djerba", label: "جربة", latitude: 33.8076, longitude: 10.8451, aliases: ["djerba", "جربة", "جربه", "حومة السوق"] },
  { key: "tataouine", label: "تطاوين", latitude: 32.9211, longitude: 10.4518, aliases: ["tataouine", "تطاوين"] },
  { key: "siliana", label: "سليانة", latitude: 36.0849, longitude: 9.3708, aliases: ["siliana", "سليانة", "سليانه"] },
  { key: "zaghouan", label: "زغوان", latitude: 36.4029, longitude: 10.1429, aliases: ["zaghouan", "زغوان"] },
  { key: "beja", label: "باجة", latitude: 36.7256, longitude: 9.1817, aliases: ["beja", "باجة", "باجه"] },
  { key: "jendouba", label: "جندوبة", latitude: 36.5011, longitude: 8.7802, aliases: ["jendouba", "جندوبة", "جندوبه"] },
  { key: "kef", label: "الكاف", latitude: 36.1683, longitude: 8.7049, aliases: ["kef", "الكاف", "كاف"] },
  { key: "sidi-bouzid", label: "سيدي بوزيد", latitude: 35.0381, longitude: 9.4858, aliases: ["sidi bouzid", "سيدي بوزيد"] },
];

export function normalizePlaceName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const CITY_BY_ALIAS = new Map<string, CityInfo>();
for (const city of TUNISIA_CITIES) {
  CITY_BY_ALIAS.set(normalizePlaceName(city.key), city);
  CITY_BY_ALIAS.set(normalizePlaceName(city.label), city);
  for (const alias of city.aliases) CITY_BY_ALIAS.set(normalizePlaceName(alias), city);
}

/** Resolves a city name from user text; Tunis when missing or unknown. */
export function resolveCity(input?: string | null): CityInfo {
  if (typeof input === "string" && input.trim() !== "") {
    const direct = CITY_BY_ALIAS.get(normalizePlaceName(input));
    if (direct) return direct;
    const normalized = normalizePlaceName(input);
    for (const city of TUNISIA_CITIES) {
      if (city.aliases.some((alias) => normalized.includes(normalizePlaceName(alias)))) {
        return city;
      }
    }
  }
  return TUNISIA_CITIES[0]!;
}

/** Finds a Tunisian city named inside a free-form message, or null. */
export function findCityInText(text: string): CityInfo | null {
  const normalized = normalizePlaceName(text);
  let best: { city: CityInfo; length: number } | null = null;
  for (const city of TUNISIA_CITIES) {
    for (const alias of city.aliases) {
      const key = normalizePlaceName(alias);
      if (key.length < 3) continue;
      if (normalized.includes(key) && (!best || key.length > best.length)) {
        best = { city, length: key.length };
      }
    }
  }
  return best?.city ?? null;
}

const DEG = Math.PI / 180;

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

function dayOfYear(year: number, month: number, day: number): number {
  const start = Date.UTC(year, 0, 1);
  const current = Date.UTC(year, month - 1, day);
  return Math.floor((current - start) / 86_400_000) + 1;
}

/** Offset of the timezone at local noon, in minutes east of UTC. */
function timezoneOffsetMinutes(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): number {
  const localNoonAsUtc = Date.UTC(year, month - 1, day, 12, 0);
  const instant = zonedTimeToUtc({ year, month, day, hour: 12, minute: 0 }, timeZone);
  return Math.round((localNoonAsUtc - instant.getTime()) / 60_000);
}

function hourAngle(altitudeDeg: number, latitudeRad: number, declination: number): number | null {
  const cosH =
    (Math.sin(altitudeDeg * DEG) - Math.sin(latitudeRad) * Math.sin(declination)) /
    (Math.cos(latitudeRad) * Math.cos(declination));
  if (cosH < -1 || cosH > 1) return null;
  return Math.acos(cosH) / DEG;
}

/**
 * Local wall-clock minutes (0..1440) for the five prayers on one calendar
 * date. Returns null for a prayer when the sun never reaches its angle
 * (extreme latitudes, irrelevant for Tunisia).
 */
export function prayerMinutesForDate(
  year: number,
  month: number,
  day: number,
  point: GeoPoint,
  timeZone: string = DEFAULT_TIMEZONE,
): Record<PrayerName, number | null> {
  const doy = dayOfYear(year, month, day);
  // Mid-day solar parameters for this calendar date.
  const gamma = ((2 * Math.PI) / 365) * (doy - 1 + 0.5);
  const eqTimeMinutes =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const declination =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const offset = timezoneOffsetMinutes(year, month, day, timeZone);
  const noonLocalMinutes = 720 - 4 * point.longitude - eqTimeMinutes + offset;
  const latRad = point.latitude * DEG;

  const fajrH = hourAngle(-18, latRad, declination);
  const sunriseH = hourAngle(-0.833, latRad, declination);
  const ishaH = hourAngle(-17, latRad, declination);
  // Standard Asr: shadow length equals object height (Shafi/Maliki).
  const asrAltitude =
    Math.atan(1 / (1 + Math.tan(Math.abs(latRad - declination)))) / DEG;
  const asrH = hourAngle(asrAltitude, latRad, declination);

  const at = (h: number | null, direction: -1 | 1): number | null =>
    h === null ? null : Math.round(noonLocalMinutes + direction * 4 * h);

  return {
    fajr: at(fajrH, -1),
    dhuhr: Math.round(noonLocalMinutes),
    asr: at(asrH, 1),
    maghrib: at(sunriseH, 1),
    isha: at(ishaH, 1),
  };
}

/** Instants of the five prayers for one local calendar day, in order. */
export function prayerTimesForDate(
  date: { year: number; month: number; day: number },
  point: GeoPoint,
  timeZone: string = DEFAULT_TIMEZONE,
): Partial<Record<PrayerName, Date>> {
  const minutes = prayerMinutesForDate(
    date.year,
    date.month,
    date.day,
    point,
    timeZone,
  );
  const result: Partial<Record<PrayerName, Date>> = {};
  for (const prayer of PRAYER_NAMES) {
    const value = minutes[prayer];
    if (value === null) continue;
    const dayOffset = Math.floor(value / 1440);
    const withinDay = ((value % 1440) + 1440) % 1440;
    const hour = Math.floor(withinDay / 60);
    const minute = withinDay % 60;
    const base = new Date(Date.UTC(date.year, date.month - 1, date.day + dayOffset));
    result[prayer] = zonedTimeToUtc(
      {
        year: base.getUTCFullYear(),
        month: base.getUTCMonth() + 1,
        day: base.getUTCDate(),
        hour,
        minute,
      },
      timeZone,
    );
  }
  return result;
}

export interface NextPrayerOccurrence {
  at: Date;
  prayer: PrayerName;
  cityLabel: string;
}

/**
 * The first selected prayer strictly after `after` (checks today and the next
 * two local days, so a timezone edge or a day boundary never returns null).
 */
export function nextPrayerOccurrence(
  after: Date,
  options: { city?: string | null; prayers?: readonly PrayerName[] } = {},
  timeZone: string = DEFAULT_TIMEZONE,
): NextPrayerOccurrence {
  const city = resolveCity(options.city);
  const selected = new Set<PrayerName>(
    options.prayers && options.prayers.length > 0 ? options.prayers : PRAYER_NAMES,
  );
  const today = zonedParts(after, timeZone);
  const start = new Date(Date.UTC(today.year, today.month - 1, today.day));

  for (let offset = 0; offset <= 2; offset += 1) {
    const day = new Date(start.getTime() + offset * 86_400_000);
    const times = prayerTimesForDate(
      { year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate() },
      city,
      timeZone,
    );
    let best: NextPrayerOccurrence | null = null;
    for (const prayer of PRAYER_NAMES) {
      if (!selected.has(prayer)) continue;
      const at = times[prayer];
      if (!at || at.getTime() <= after.getTime()) continue;
      if (!best || at.getTime() < best.at.getTime()) {
        best = { at, prayer, cityLabel: city.label };
      }
    }
    if (best) return best;
  }

  // Unreachable outside polar latitudes; fall back to tomorrow's Fajr-ish.
  return {
    at: new Date(after.getTime() + 24 * 3_600_000),
    prayer: "fajr",
    cityLabel: city.label,
  };
}
