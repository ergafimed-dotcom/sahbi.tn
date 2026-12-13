/**
 * Proactive conversation initiatives: the pure rules.
 *
 * Sahbi may start a light message ONLY inside the 20-hour window opened by
 * the user's last message, after a quiet period, at most a few times a day,
 * with a minimum gap between initiatives, and never the same phrasing twice
 * in a row. Everything here is deterministic and unit tested.
 */

import { fillTemplate } from "@/lib/plans/policy";

export const INITIATIVE_DEFAULTS = {
  /** Strict window: more than 20 h after the user's last message = no initiative. */
  windowHours: 20,
  /** The conversation must be quiet this long (no message of any role). */
  quietMinutes: 90,
  /** Hard cap per conversation per Africa/Tunis day. */
  dailyMax: 3,
  /** Minimum gap between two initiatives. */
  minGapHours: 3,
} as const;

export interface InitiativeWindowInput {
  now: Date;
  /** Last message the USER sent in this conversation. Required. */
  lastUserMessageAt: Date | null;
  /** Last message of any role (user or assistant). */
  lastMessageAt: Date | null;
  /** Last initiative sent to this conversation. */
  lastSentAt: Date | null;
  /** Initiatives already sent today (Africa/Tunis day). */
  sentToday: number;
  windowHours?: number;
  quietMinutes?: number;
  dailyMax?: number;
  minGapHours?: number;
}

export function canInitiate(input: InitiativeWindowInput): boolean {
  if (!input.lastUserMessageAt) return false;

  const now = input.now.getTime();
  const windowMs =
    (input.windowHours ?? INITIATIVE_DEFAULTS.windowHours) * 3_600_000;
  const quietMs = (input.quietMinutes ?? INITIATIVE_DEFAULTS.quietMinutes) * 60_000;
  const gapMs = (input.minGapHours ?? INITIATIVE_DEFAULTS.minGapHours) * 3_600_000;
  const dailyMax = input.dailyMax ?? INITIATIVE_DEFAULTS.dailyMax;

  // Strict 20-hour rule, measured from the user's own last message.
  if (now - input.lastUserMessageAt.getTime() > windowMs) return false;

  // Never interrupt an ongoing exchange.
  if (input.lastMessageAt && now - input.lastMessageAt.getTime() < quietMs) {
    return false;
  }

  // No burst of initiatives, and a hard daily cap.
  if (input.lastSentAt && now - input.lastSentAt.getTime() < gapMs) return false;
  if (input.sentToday >= dailyMax) return false;

  return true;
}

export interface InitiativeTemplates {
  /** Pools of Darja templates; `{name}`, `{topic}` and `{task}` are filled. */
  absence: readonly string[];
  topic: readonly string[];
  task: readonly string[];
}

export interface ComposeInitiativeInput {
  name: string;
  /** Short excerpt of the last user message. */
  topic?: string | null;
  /** One open task/commitment title. */
  task?: string | null;
  /** Last template id (`topic:1`), never repeated twice in a row. */
  lastTemplate?: string | null;
  templates: InitiativeTemplates;
  /** Varies the pick between conversations and days. */
  seed: number;
}

export interface ComposedInitiative {
  /** Stable id: category + pool index. */
  template: string;
  text: string;
}

function clean(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  const flat = value.replace(/\s+/g, " ").trim();
  if (flat.length === 0) return null;
  return flat.length > max ? `${flat.slice(0, max).trimEnd()}…` : flat;
}

/**
 * Picks the most contextual available template: an open task first, then the
 * last topic, then a plain friendly check-in. Returns null when every pool is
 * empty.
 */
export function composeInitiative(
  input: ComposeInitiativeInput,
): ComposedInitiative | null {
  const name = input.name.trim() || "صاحبي";
  const topic = clean(input.topic, 60);
  const task = clean(input.task, 80);

  const categories: Array<{
    id: "task" | "topic" | "absence";
    pool: readonly string[];
    values: Record<string, string>;
  }> = [];

  if (task) {
    categories.push({ id: "task", pool: input.templates.task, values: { name, task } });
  }
  if (topic) {
    categories.push({ id: "topic", pool: input.templates.topic, values: { name, topic } });
  }
  categories.push({ id: "absence", pool: input.templates.absence, values: { name } });

  for (const category of categories) {
    const pool = category.pool.filter((template) => template.trim().length > 0);
    if (pool.length === 0) continue;

    let index = Math.abs(Math.trunc(input.seed)) % pool.length;
    if (input.lastTemplate === `${category.id}:${index}` && pool.length > 1) {
      index = (index + 1) % pool.length;
    }

    const template = pool[index];
    if (!template) continue;

    return {
      template: `${category.id}:${index}`,
      text: fillTemplate(template, category.values),
    };
  }

  return null;
}
