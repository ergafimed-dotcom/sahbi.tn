/**
 * Default bot configuration (persona, copy, initiative templates, weights).
 *
 * Pure and client-safe: the server config loader merges these with the
 * `bot_config` table, and the admin UI shows them as the "default" value.
 * They mirror the 0022 / 0025 seeds.
 */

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
    "الميزة هاذي في الباقات المدفوعة (Pro / Studio Pro). في Free عندك المحادثة، التذكيرات والمهام البسيطة، الملاحظات، قراءة الصور والوثائق والصوت، الصور العادية، والصفحات التفاعلية. تحب تفتحها؟ شوف sahbi.tn/tarifs.",
  "copy.upsell":
    "تحب تفتح الصور، الفيديو، البحث العميق وربط الحسابات؟ شوف الباقات في sahbi.tn/tarifs.",
  "copy.referral_reward":
    "صديقك فتح حساب بكودك: +{amount} نقطة. باقي {remaining} دعوات في Free.",
  "copy.referral_capped":
    "وصلت للحد 4 أصدقاء في Free (300 نقطة كحد أقصى). للمزيد بدّل لـ Pro.",
  "copy.arabic_invite":
    "بالمناسبة، تحب تكتبلي بالحروف العربية؟ أنا تونسي ونفهم الدارجة العربية أحسن، وإذا تحب تكمّل بلغتك عادي، نتبعك 😄",
  "copy.promo": "",
  "copy.promo_detail": "",
  "copy.promo_started_at": "",
  "copy.promo_until": "",
  "initiative.enabled": true,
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
    "Free: 200 نقطة، محادثة تونسية، تذكيرات ومهام بسيطة، ملاحظات، قراءة الصور والوثائق والصوت، صور متوسطة الجودة (1 نقطة) وصفحات تفاعلية.",
  "plan.pro.pitch":
    "Pro: كل ميزات Free + صور 2K HD (2 نقاط)، الفيديو (5 نقاط)، البحث العميق، ربط الحسابات ونقاط أكثر.",
  "plan.studio_pro.pitch":
    "Studio Pro: للفريق والاستعمال الكثيف: حدود أعلى، أولوية، وكل ميزات Pro.",
  "plan.pro.price_tnd": 70,
  "plan.studio_pro.price_tnd": 140,
  "weights.welcome_credits": 120,
  "weights.referral_credits": 25,
  "weights.max_referral_rewards": 4,
  "weights.free_credit_cap": 220,
  "weights.tokens_per_credit": 2500,
  "weights.low_credit_threshold": 10,
  "weights.initiative_window_hours": 20,
  "weights.initiative_quiet_minutes": 90,
  "weights.initiative_daily_max": 3,
  "weights.initiative_min_gap_hours": 3,
};
