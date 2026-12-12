/**
 * Detects "build me a web page" and "show my dashboard" requests.
 * Deterministic: the fast path answers those with a published link, never
 * with code pasted in the chat. Pure, unit-tested.
 */

export type WebRequest =
  | { kind: "dashboard" }
  | { kind: "page"; brief: string };

const PAGE_NOUN =
  /(صفحة|موقع|سايت|page\b|website|site\b|landing|web ?app|تطبيق ويب)/i;
const HTML_CSS = /(html|css|javascript|\bjs\b)/i;
const ACTION =
  /(اعمل|اعمللي|دير|ديرلي|اصنع|انشئ|أنشئ|اكتب|برمج|طور|انشر|استعرض|استعراض|create|make|build|generate|code|deploy|demo)/i;
const QUESTION =
  /(شنوة|شنو معنى|كيفاش|علاش|شرح|فسر|explique|explain|difference|فرق|what is|how to learn)/i;

export function parseWebRequest(text: string): WebRequest | null {
  const t = text.trim();
  if (/(dashboard|لوحة تحكم|لوحة القيادة|لوحتي|tableau de bord)/i.test(t)) {
    return { kind: "dashboard" };
  }
  const action = ACTION.test(t);
  if (!action) return null;
  if (PAGE_NOUN.test(t)) return { kind: "page", brief: t };
  // "html + css" without a page noun only counts as a build request when
  // it is not an explanation question.
  if (HTML_CSS.test(t) && !QUESTION.test(t)) return { kind: "page", brief: t };
  return null;
}

export interface PageEditRequest {
  /** What the user wants changed, in their own words. */
  instruction: string;
}

const EDIT_VERB =
  /(عدّل|عدل|بدّل|بدل|غيّر|غير|تعديل|حسّن|حسن|طور|\bupdate\b|\bedit\b|\bmodify\b|\bchange\b|\bimprove\b)/i;
const PAGE_WORD = /(صفحة|صفحتي|الصفحة|\bpage\b|\bsite\b|موقع|سايت)/i;

/**
 * Detects "edit my page" requests: an edit verb AND a page word.
 * The caller edits the latest page of the SAME user in place.
 */
export function parsePageEditRequest(text: string): PageEditRequest | null {
  const t = text.trim();
  if (!EDIT_VERB.test(t) || !PAGE_WORD.test(t)) return null;
  return { instruction: t };
}
