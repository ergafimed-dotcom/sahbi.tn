/**
 * Feature policy: what a plan may use, and what a turn needs before it runs.
 *
 * The matrix is intentionally small and explicit. Free keeps the whole
 * conversational core: reading what the user sends (images, documents, files,
 * voice), standard image generation, pages (including small interactive ones),
 * reminders, tasks, notes and quick help. HD images, video, deep web search,
 * account linking and extra sessions are paid perks.
 *
 * Pure: no env, no server import, unit tested.
 */

import type { AccountPlan } from "@/lib/contracts/plans";

export const PLAN_FEATURES = [
  "chat",
  "reminders",
  "tasks",
  "notes",
  "quick-help",
  "media-read",
  "image",
  "page-publish",
  "image-hd",
  "video",
  "deep-search",
  "account-linking",
  "extra-session",
] as const;

export type PlanFeature = (typeof PLAN_FEATURES)[number];

/** Features included in Free (everything else needs Pro or Studio Pro). */
export const FREE_FEATURES: readonly PlanFeature[] = [
  "chat",
  "reminders",
  "tasks",
  "notes",
  "quick-help",
  "media-read",
  "image",
  "page-publish",
];

export const FEATURE_LABELS: Record<PlanFeature, { fr: string; ar: string }> = {
  chat: { fr: "la conversation", ar: "المحادثة" },
  reminders: { fr: "les rappels", ar: "التذكيرات" },
  tasks: { fr: "les tâches", ar: "المهام" },
  notes: { fr: "les notes", ar: "الملاحظات" },
  "quick-help": { fr: "l’aide rapide", ar: "المساعدة السريعة" },
  "media-read": {
    fr: "la lecture des images, documents et vocaux",
    ar: "قراءة الصور والوثائق والرسائل الصوتية",
  },
  image: { fr: "les images standard", ar: "الصور العادية" },
  "page-publish": { fr: "les pages", ar: "الصفحات" },
  "image-hd": { fr: "les images HD", ar: "الصور HD" },
  video: { fr: "la vidéo", ar: "الفيديو" },
  "deep-search": { fr: "la recherche approfondie", ar: "البحث العميق" },
  "account-linking": { fr: "la connexion de comptes", ar: "ربط الحسابات" },
  "extra-session": { fr: "les sessions supplémentaires", ar: "الجلسات الإضافية" },
};

export function canUseFeature(plan: AccountPlan, feature: PlanFeature): boolean {
  if (plan === "free") return FREE_FEATURES.includes(feature);
  // Pro and Studio Pro unlock every feature; Studio Pro only raises limits.
  return true;
}

/** Brain tools that belong to a gated feature (null = always allowed). */
export function featureForTool(toolName: string): PlanFeature | null {
  switch (toolName) {
    case "sahbi_web_search":
    case "sahbi_web_extract":
      return "deep-search";
    case "sahbi_app_connect":
    case "sahbi_app_list_tools":
    case "sahbi_app_execute":
    case "sahbi_app_status":
      return "account-linking";
    default:
      return null;
  }
}

export function canUseTool(plan: AccountPlan, toolName: string): boolean {
  const feature = featureForTool(toolName);
  return feature === null ? true : canUseFeature(plan, feature);
}

export interface PlanContext {
  plan: AccountPlan;
  credits: number;
}

/**
 * At zero credits every reply is blocked, including the deterministic fast
 * paths. Account deletion stays available: it costs no model call and is a
 * right, not a feature.
 */
const ZERO_CREDIT_COMMANDS: ReadonlySet<string> = new Set([
  "deletion_cancel",
  "account_delete_request",
  "account_delete_confirm",
  "messages_delete_request",
  "messages_delete_confirm",
]);

export function canReplyAtZeroCredits(commandKind: string | null | undefined): boolean {
  return commandKind ? ZERO_CREDIT_COMMANDS.has(commandKind) : false;
}

export function hasCredits(context: PlanContext): boolean {
  return context.credits > 0;
}

export function isLowOnCredits(context: PlanContext, threshold = 10): boolean {
  return context.credits > 0 && context.credits <= threshold;
}

/** Fills `{name}` placeholders and leaves unknown ones untouched. */
export function fillTemplate(
  template: string,
  values: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}
