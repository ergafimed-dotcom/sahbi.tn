/**
 * How long we have been talking, in Tunisian Arabic, for the light
 * "أنا صاحبك، عندي معاك..." joke. Pure and exact: never invented.
 */

/** Arabic count: 1 and 11+ take the singular, 2-10 the plural. */
function unit(value: number, one: string, many: string): string {
  const word = value === 1 || value >= 11 ? one : many;
  return `${value} ${word}`;
}

export function friendshipDuration(startedAt: string | Date, now: Date = new Date()): string | null {
  const start = startedAt instanceof Date ? startedAt : new Date(startedAt);
  const ms = now.getTime() - start.getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;

  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / (24 * 60));
  const hours = Math.floor((minutes % (24 * 60)) / 60);
  const rest = minutes % 60;

  const parts = (values: Array<[number, string, string]>): string =>
    values
      .filter(([value]) => value > 0)
      .map(([value, one, many]) => unit(value, one, many))
      .join(" و ");

  if (days > 0) return parts([[days, "يوم", "أيام"], [hours, "ساعة", "سوايع"]]);
  if (hours > 0) return parts([[hours, "ساعة", "سوايع"], [rest, "دقيقة", "دقايق"]]);
  return rest > 0 ? unit(rest, "دقيقة", "دقايق") : "شوية دقايق";
}
