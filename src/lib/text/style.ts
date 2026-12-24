/**
 * Final style pass on text the bot produces.
 *
 * The prompt forbids the long dash, but a prompt is a request, not a
 * guarantee: every outgoing answer also goes through `stripEmDashes`, so an
 * em dash can never reach WhatsApp or the site window even when a model
 * ignores the rule. Only the long dashes are touched; hyphens in words,
 * ranges and URLs stay exactly as written.
 */

/**
 * Em dash and horizontal bar, with the spaces around them. The en dash (–)
 * is deliberately kept: it is a real range/typography sign ("2–3 دقائق"),
 * not the stylistic em dash the rule bans.
 */
const LONG_DASH = /[ \t]*[\u2014\u2015][ \t]*/g;

/** Replaces every long dash with a plain hyphen separator. */
export function stripEmDashes(text: string): string {
  if (!text.includes("\u2014") && !text.includes("\u2015")) return text;
  return text
    .replace(LONG_DASH, " - ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/(?:- ){2,}/g, "- ")
    .replace(/^[ \t]+|[ \t]+$/gm, "");
}
