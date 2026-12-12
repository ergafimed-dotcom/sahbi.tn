/** Cleanup of model-generated HTML before it is published. Pure. */

/** Strips markdown fences and guarantees a full HTML document. */
export function normalizeGeneratedHtml(raw: string): string {
  let html = raw.trim();
  html = html.replace(/^```(?:html)?\s*/i, "").replace(/```\s*$/, "").trim();
  if (!/<html[\s>]/i.test(html)) {
    html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sahbi</title></head><body>${html}</body></html>`;
  }
  return html;
}

/** A short human title for the page index (first line, tags stripped). */
export function pageTitle(brief: string): string {
  const clean = brief
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (clean.length > 0 ? clean : "Sahbi page").slice(0, 80);
}
