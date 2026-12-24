/** Curated Tunisian skills injected into the WhatsApp brain. */

export const SKILL_IDS = [
  "dialect-core",
  "bills",
  "money",
  "admin",
  "work-study",
  "family-daily",
  "trust-safety",
  "day-planning",
  "quick-decisions",
  "study-summary",
  "calm-focus",
  "task-craft",
  "apps",
] as const;

export type SkillId = (typeof SKILL_IDS)[number];

export interface Skill {
  id: SkillId;
  /** Short Arabic label shown in the skill header. */
  label: string;
  /** Always injected, never routed by keywords. */
  always?: boolean;
  /** Never inject more than this many characters of this skill. */
  maxChars: number;
  /** Empty regex = never routed. */
  triggers: RegExp;
  /** Compact playbook, written for a WhatsApp answer. */
  content: string;
}
