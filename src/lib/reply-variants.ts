/**
 * Varied Darja phrasings for deterministic failures.
 *
 * The model is told never to repeat a canned closing line; the code paths
 * that answer WITHOUT the model follow the same rule. Pools stay short and
 * honest: they never claim an action succeeded.
 */

/** Deterministic pick so callers can test it with an injected seed. */
export function pickVariant<T>(pool: readonly T[], seed: number = Date.now()): T {
  const index = Math.abs(Math.trunc(seed)) % pool.length;
  return pool[index] as T;
}

export const PUBLISH_FAILURE_REPLIES = [
  "النشر ما نجحش هالمرة 🙏 نعاودوها كي تحب، ولا بدّل الطلب شوية.",
  "ما قدرتش نطلع الصفحة للويب توة. عاود جرّب بعد شوية، ولا قولّي نبدّل الصياغة.",
  "الصفحة ما تنشرتش. خلّي الكلام معايا هنا، وكي تحب نعاود المحاولة.",
] as const;

export const IMAGE_FAILURE_REPLIES = [
  "الرسم ما نجحش توة 🙏 عاود وصفلي الصورة بكلمات أخرى، ونحاول من جديد.",
  "ما طلعتش الصورة باهية هالمرة. بدّل الوصف شوية وعاود.",
  "الصورة ما تجهزتش. جرّب وصف أبسط ولا أوضح، ونعاود.",
] as const;

export const DELIVERY_FAILURE_REPLIES = [
  "الإرسال تعثّر توة 🙏 عاود جرّب بعد لحظات.",
  "ما نجحش الإرسال هالمرة. عاود الطلب بعد شوية.",
] as const;
