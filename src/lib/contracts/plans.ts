/**
 * Plan catalogue shared by the website, the bot and the admin tools.
 *
 * Prices are in Tunisian dinars (TND) and are display data only: no payment
 * gateway is wired yet, activation stays manual (0022 credit_packs).
 * Pure and isomorphic: no env, no server import.
 */

export const ACCOUNT_PLANS = ["free", "pro", "studio-pro"] as const;
export type AccountPlan = (typeof ACCOUNT_PLANS)[number];

export function isAccountPlan(value: unknown): value is AccountPlan {
  return typeof value === "string" && (ACCOUNT_PLANS as readonly string[]).includes(value);
}

export interface PlanPrice {
  /** Promotional first month. */
  firstMonthTnd: number;
  /** Regular monthly price. */
  monthlyTnd: number;
  /** Yearly price. */
  yearlyTnd: number;
}

export interface PlanDefinition {
  id: AccountPlan;
  name: string;
  tagline: { fr: string; ar: string };
  price: PlanPrice | null;
  features: { fr: readonly string[]; ar: readonly string[] };
}

/**
 * Free-plan credit rules. They mirror supabase/migrations/0022/0029:
 * 200 welcome credits + 25 per qualified friend, capped at 4 friends
 * (200 + 4 * 25 = 300).
 */
export const FREE_CREDIT_RULES = {
  welcome: 200,
  referral: 25,
  maxReferralRewards: 4,
  cap: 300,
} as const;

/** Internal cost basis: one credit is 2 500 tokens (never shown to users). */
export const TOKENS_PER_CREDIT = 2500;

/** Paid-plan bonus for linking an identity or an extra session code. */
export const PAID_ADD_ACCOUNT_CREDITS = 35;

/**
 * Fixed credit costs shown to users:
 * - image standard (medium quality, 1024): 1 credit
 * - image HD (2K, 2048): 2 credits
 * - video (deferred until a video backend is wired): 5 credits
 */
export const IMAGE_CREDIT_COSTS = { standard: 1, hd: 2 } as const;

export const VIDEO_CREDIT_COSTS = 5 as const;

export const PLAN_DEFINITIONS: Record<AccountPlan, PlanDefinition> = {
  free: {
    id: "free",
    name: "Free",
    tagline: {
      fr: "Pour découvrir Sahbi sur WhatsApp.",
      ar: "باش تكتشف Sahbi على واتساب.",
    },
    price: null,
    features: {
      fr: [
        "200 crédits offerts à l’ouverture",
        "Chat en dialecte tunisien, français, arabe et anglais",
        "Lecture des images, documents, fichiers et vocaux",
        "Images standard (1 crédit ; HD 2K réservée à Pro, 2 crédits)",
        "Tâches, rappels, notes et aide rapide",
        "Pages interactives (dashboard, jeu, simulation)",
        "1 ami = 25 crédits, jusqu’à 4 amis (300 max)",
      ],
      ar: [
        "200 نقطة مجانية في البداية",
        "محادثة بالدارجة التونسية، الفرنسية، العربية والإنجليزية",
        "قراءة الصور والوثائق والملفات والرسائل الصوتية",
        "صور متوسطة الجودة (1 نقطة) و2K HD للباقات المدفوعة (2 نقاط)",
        "مهام، تذكيرات، ملاحظات ومساعدة سريعة",
        "صفحات تفاعلية (dashboard، لعبة، محاكاة)",
        "1 صديق = 25 نقطة، حتى 4 أصدقاء (300 كحد أقصى)",
      ],
    },
  },
  pro: {
    id: "pro",
    name: "Pro",
    tagline: {
      fr: "Pour ceux qui utilisent Sahbi tous les jours.",
      ar: "للي يستعمل Sahbi كل يوم.",
    },
    price: { firstMonthTnd: 49, monthlyTnd: 70, yearlyTnd: 700 },
    features: {
      fr: [
        "Tout ce qui est inclus dans Free",
        "Images HD 2K (2 crédits) et vidéo (5 crédits)",
        "Recherche approfondie sur le web",
        "Connexion de comptes (Gmail, Canva…)",
        "Sessions WhatsApp supplémentaires",
      ],
      ar: [
        "كل ما في Free",
        "صور 2K HD (2 نقاط) وفيديو (5 نقاط)",
        "البحث العميق في الويب",
        "ربط الحسابات (Gmail، Canva…)",
        "جلسات واتساب إضافية",
      ],
    },
  },
  "studio-pro": {
    id: "studio-pro",
    name: "Studio Pro",
    tagline: {
      fr: "Pour les équipes et l’usage intensif.",
      ar: "للفرق والاستعمال الكثيف.",
    },
    price: { firstMonthTnd: 100, monthlyTnd: 140, yearlyTnd: 1400 },
    features: {
      fr: [
        "Tout ce qui est inclus dans Pro",
        "Limites plus hautes",
        "Priorité de traitement",
      ],
      ar: ["كل ما في Pro", "حدود أعلى", "أولوية في المعالجة"],
    },
  },
};

export interface CreditPack {
  id: string;
  name: string;
  credits: number;
  /** Tunisian dinars; the catalogue never goes above 10 TND per pack. */
  priceTnd: number;
}

/** Mirrors the credit_packs seed of 0022 (max 10 TND per pack). */
export const CREDIT_PACKS: readonly CreditPack[] = [
  { id: "starter", name: "Découverte", credits: 40, priceTnd: 2 },
  { id: "plus", name: "Booster", credits: 100, priceTnd: 5 },
  { id: "max", name: "Max", credits: 200, priceTnd: 10 },
] as const;

/** WhatsApp number used by the invitation QR when the env has none. */
export const DEFAULT_WHATSAPP_NUMBER = "+21656064590";
