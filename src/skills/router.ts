/**
 * Selective skill routing.
 *
 * Injecting the whole catalog in every turn would burn tokens and blur the
 * instructions. The router picks at most two matching playbooks per message,
 * always with the dialect core, and renders them inside a fixed character
 * budget. Pure functions: unit tested without a model.
 */

import { CORE_SKILL_ID, SKILLS, getSkill } from "./catalog";
import type { Skill, SkillId } from "./types";

/** Total characters of skill text injected in one turn (core included). */
export const SKILL_CHAR_BUDGET = 4_600;
/** Never route more than this many optional skills per message. */
export const MAX_ROUTED_SKILLS = 2;

function countMatches(skill: Skill, text: string): number {
  if (skill.always) return 0;
  const flags = skill.triggers.flags.includes("g")
    ? skill.triggers.flags
    : `${skill.triggers.flags}g`;
  const re = new RegExp(skill.triggers.source, flags);
  return text.match(re)?.length ?? 0;
}

/**
 * Returns the optional skills whose triggers fire in `text`, strongest first.
 * Deterministic: ties keep the catalog order, so tests and replies are stable.
 */
export function selectSkills(text: string, max = MAX_ROUTED_SKILLS): SkillId[] {
  const message = text.trim();
  if (message.length === 0) return [];

  const scored = SKILLS.filter((skill) => !skill.always)
    .map((skill, index) => ({ id: skill.id, score: countMatches(skill, message), index }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);

  return scored.slice(0, Math.max(1, Math.min(4, max))).map((entry) => entry.id);
}

/**
 * Renders the core skill plus the selected ones, truncated to `budget`.
 * A missing/unknown id is skipped instead of throwing: a bad route must
 * never break a reply.
 */
export function renderSkills(
  ids: readonly SkillId[] | readonly string[],
  budget = SKILL_CHAR_BUDGET,
): string {
  const selected: SkillId[] = [CORE_SKILL_ID];
  for (const id of ids) {
    if (typeof id !== "string" || id === CORE_SKILL_ID) continue;
    if (!(SKILLS as readonly Skill[]).some((skill) => skill.id === id)) continue;
    const valid = id as SkillId;
    if (!selected.includes(valid)) selected.push(valid);
  }

  const parts: string[] = [];
  let remaining = Math.max(0, budget);
  for (const id of selected) {
    if (remaining <= 0) break;
    const skill = getSkill(id);
    const body = skill.content.slice(0, Math.min(skill.maxChars, remaining)).trimEnd();
    if (body.length === 0) break;
    parts.push(body);
    remaining -= body.length;
  }
  return parts.join("\n\n");
}

/** Convenience: route one message and render its skill block. */
export function skillBlockForText(text: string, budget = SKILL_CHAR_BUDGET): string {
  return renderSkills(selectSkills(text), budget);
}
