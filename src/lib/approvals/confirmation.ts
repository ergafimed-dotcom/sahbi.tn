/**
 * Explicit confirmation gate for sensitive actions.
 *
 * The old regex accepted only a handful of words, so «بعثو» or «ماشي» left a
 * real approval pending until it expired. This list stays an ALLOW-list of
 * whole-message answers: a sentence that merely contains «نعم» never
 * executes anything.
 */

const EXPLICIT_CONFIRMATION =
  /^(?:أكد|اكد|أكّد|اكّد|نعم|أيوه|ايوه|إيه|ايه|واه|صحيح|موافق|يكفي|بعثو|ابعثو|بعثها|ابعثها|أبعث|ابعث|تم|ok|okay|oui|yes|yep|send|send it|confirm)[\s.!،؟]*$/i;

export function isExplicitConfirmation(text: string): boolean {
  return EXPLICIT_CONFIRMATION.test(text.trim());
}

/** Whole-message "no": used to cancel a pending invitation, never a side effect. */
const EXPLICIT_REFUSAL =
  /^(?:لا|لأ|لّا|موش|ماشي\\s+لازمة|ألغي|الغي|إلغاء|الغاء|إلغاء الطلب|الغاء الطلب|non|no|nope|cancel|stop)[\s.!،؟]*$/i;

export function isExplicitRefusal(text: string): boolean {
  return EXPLICIT_REFUSAL.test(text.trim());
}
