/**
 * Dynamic bot configuration.
 *
 * Reads `bot_config` through `bot_config_get()` (service role) with a short
 * in-process cache, and always falls back to the defaults below when the table
 * is missing, empty or unreachable. The defaults mirror the 0022 seed.
 *
 * Server-only: never import this from a client component.
 */

import type { BotCopy, BotConfigView, BotPersona } from "@/lib/contracts/bot";
import { logger } from "@/lib/logger";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const DEFAULT_BOT_CONFIG: Record<string, unknown> = {
  "persona.name": "Sahbi",
  "persona.meaning":
    "Sahbi (صاحبي) كلمة تونسية معناها «صديقي». ماهيش اختصار ولا اسم روبوت.",
  "persona.identity":
    "أنا Sahbi، صاحبك التونسي الذكي على واتساب. نحكي دارجة تونسية طبيعية ونعاونك في المهام، التذكيرات، الملاحظات، الكتابة، والصفحات.",
  "persona.tone":
    "ودود، مباشر، ذكي وبلا إلحاح. نعطي الجواب النافع أول، من بعد التفاصيل إذا لزم.",
  "persona.language":
    "دارجة تونسية طبيعية (advanced): ما...ش، موش، فمّة، مافمّاش، باش، قاعد، هاذا، هاذي، إلي، متاع، شنوة، وقتاش، برشا. بلا خلط مغربي/شرقي وبلا فصحى مترجمة.",
  "copy.welcome":
    "أهلا بيك يا صاحبي! أنا Sahbi. عندك {credits} نقطة مجانية باش تبدأ. اسألني أي حاجة ولا ابعتلي تذكير.",
  "copy.low_credits":
    "باقيلك {credits} نقطة برك. إذا تحب تكمّل اشحن من sahbi.tn/tarifs ولا بدّل لـ Pro.",
  "copy.out_of_credits":
    "الرصيد متاعك كمّل يا صاحبي (0 نقطة). باش تكمّل: اشحن نقاط من sahbi.tn/tarifs، ولا بدّل لباقة Pro ولا Studio Pro. أنا هنا كي ترجع 😎",
  "copy.feature_locked":
    "الميزة هاذي في الباقات المدفوعة. في Free عندك المحادثة، التذكيرات والمهام البسيطة، والملاحظات. تحب تفتحها؟ شوف sahbi.tn/tarifs.",
  "copy.upsell":
    "تحب تفتح الصور، الفيديو، البحث العميق وربط الحسابات؟ شوف الباقات في sahbi.tn/tarifs.",
  "copy.referral_reward":
    "صديقك فتح حساب بكودك: +{amount} نقطة. باقي {remaining} دعوات في Free.",
  "copy.referral_capped":
    "وصلت للحد 4 أصدقاء في Free (220 نقطة كحد أقصى). للمزيد بدّل لـ Pro.",
  "copy.arabic_invite":
    "بالمناسبة، تحب تكتبلي بالحروف العربية؟ أنا تونسي ونفهم الدارجة العربية أحسن، وإذا تحب تكمّل بلغتك عادي، نتبعك 😄",
  "initiative.absence": [
    "يا {name}، وينك اليومين هاذي؟ 😄 إذا تحب نعاونك في حاجة، أنا هنا.",
    "يا {name}، ما سمعتش خبرك من شوية. كي ترجع، قلّي شنوة الجديد ولا خلّيني نذكّرك بحاجة.",
  ],
  "initiative.topic": [
    "يا {name}، نتفكر آخر حاجة حكينا عليها: {topic}. تحب نكمّلوها ولا نبدلو الموضوع؟",
    "يا {name}، رجعت نتفكر «{topic}». إذا مازال يهمّك، نجم نعاونك فيه توة.",
  ],
  "initiative.task": [
    "يا {name}، {task} مازالت مفتوحة عندك. تحب نذكّرك بيها ولا نأجلها؟",
    "يا {name}، فكرة صغيرة: {task} — نكمّلوها اليوم ولا نشوفوها من بعد؟",
  ],
  "plan.free.pitch":
    "Free: 120 نقطة، محادثة تونسية، تذكيرات ومهام بسيطة، ملاحظات ومساعدة سريعة.",
  "plan.pro.pitch":
    "Pro: كل ميزات Free + الصور، الفيديو، البحث العميق، ربط الحسابات ونقاط أكثر.",
  "plan.studio_pro.pitch":
    "Studio Pro: للفريق والاستعمال الكثيف: حدود أعلى، أولوية، وكل ميزات Pro.",
  "plan.pro.price_tnd": 70,
  "plan.studio_pro.price_tnd": 140,
  "weights.welcome_credits": 120,
  "weights.referral_credits": 25,
  "weights.max_referral_rewards": 4,
  "weights.free_credit_cap": 220,
  "weights.credits_per_1k_tokens": 1,
  "weights.low_credit_threshold": 10,
  "weights.initiative_window_hours": 20,
  "weights.initiative_quiet_minutes": 90,
  "weights.initiative_daily_max": 3,
  "weights.initiative_min_gap_hours": 3,
};

const CACHE_TTL_MS = 60_000;

let cache: { at: number; value: Record<string, unknown> } | null = null;

function merge(remote: Record<string, unknown>): Record<string, unknown> {
  return { ...DEFAULT_BOT_CONFIG, ...remote };
}

/**
 * Whole configuration, cached for a minute. Any failure returns the defaults:
 * a database blip must never break a reply.
 */
export async function getBotConfig(): Promise<Record<string, unknown>> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;

  try {
    const { data, error } = await getSupabaseAdmin().rpc("bot_config_get");
    if (error) throw new Error(error.message);
    if (data && typeof data === "object" && !Array.isArray(data)) {
      const value = merge(data as Record<string, unknown>);
      cache = { at: Date.now(), value };
      return value;
    }
  } catch (error) {
    logger.warn("bot_config.unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return merge({});
}

/** Upserts one key and refreshes the cache. Admin endpoint only. */
export async function setBotConfig(
  key: string,
  value: unknown,
): Promise<{ key: string; value: unknown; updatedAt: string }> {
  const { data, error } = await getSupabaseAdmin().rpc("bot_config_set", {
    p_key: key,
    p_value: value,
  });
  if (error) throw new Error(error.message);
  cache = null;
  return data as { key: string; value: unknown; updatedAt: string };
}

/** Test/admin helper: forget the cached copy. */
export function clearBotConfigCache(): void {
  cache = null;
}

export function botConfigNumber(
  config: Record<string, unknown>,
  key: string,
  fallback: number,
): number {
  const value = config[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** String or array-of-strings setting, with a safe fallback. */
export function botConfigStrings(
  config: Record<string, unknown>,
  key: string,
  fallback: readonly string[],
): string[] {
  const value = config[key];
  if (Array.isArray(value)) {
    const strings = value.filter(
      (item): item is string => typeof item === "string" && item.trim().length > 0,
    );
    if (strings.length > 0) return strings;
  }
  if (typeof value === "string" && value.trim().length > 0) return [value];
  return [...fallback];
}

export function botPersona(config: Record<string, unknown>): BotPersona {
  const text = (key: string): string | undefined => {
    const value = config[key];
    return typeof value === "string" && value.trim().length > 0 ? value : undefined;
  };
  return {
    name: text("persona.name"),
    meaning: text("persona.meaning"),
    identity: text("persona.identity"),
    tone: text("persona.tone"),
    language: text("persona.language"),
  };
}

export function botCopy(config: Record<string, unknown>): BotCopy {
  const text = (key: string): string | undefined => {
    const value = config[key];
    return typeof value === "string" && value.trim().length > 0 ? value : undefined;
  };
  return {
    welcome: text("copy.welcome"),
    lowCredits: text("copy.low_credits"),
    outOfCredits: text("copy.out_of_credits"),
    featureLocked: text("copy.feature_locked"),
    upsell: text("copy.upsell"),
    referralReward: text("copy.referral_reward"),
    referralCapped: text("copy.referral_capped"),
    arabicInvite: text("copy.arabic_invite"),
  };
}

export function botConfigView(config: Record<string, unknown>): BotConfigView {
  return { persona: botPersona(config), copy: botCopy(config) };
}
