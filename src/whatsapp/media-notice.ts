/**
 * Unavailable-media placeholders.
 *
 * Some clients and bridges deliver a message whose attachment could not be
 * fetched as a literal marker: `<document omis>`, `<image omise>`,
 * `<message vocal omis>`, `[Image omitted]`, `صورة محذوفة`... Passing that
 * marker to the model invites it to guess the missing content. We detect it,
 * strip it, and either answer deterministically (marker alone) or tell the
 * model explicitly that the attachment is unreadable (marker + real text).
 *
 * Pure: no I/O, fully covered by unit tests.
 */

const BRACKETED =
  /[<[(]\s*(?:(?:document|image|photo|audio|voice|video|fichier|media|média|attachment|pi[eè]ce\s+jointe|message\s+vocal|صورة|ملف|مستند|فويس|رسالة\s+صوتية|فيديو)\s*)?(?:omis[e]?|manquant[e]?|indisponible|unavailable|omitted|not\s+available|محذوف[ةه]?|غير\s+متاح[ةه]?|ما\s+وصلش)\s*[>\])]/gi;

const BARE =
  /(?:pi[eè]ce\s+jointe|fichier|document|image|photo|audio|voice\s*note|message\s+vocal|attachment|media|média|الوسيط|المرفق|صورة|ملف|مستند|فويس|رسالة\s+صوتية|فيديو)\s+(?:omis[e]?|manquant[e]?|indisponible|unavailable|omitted|محذوف[ةه]?|غير\s+متاح[ةه]?|ما\s+وصلش)/gi;

/** Sentinel stored in history when the message contained nothing but a marker. */
export const UNAVAILABLE_MEDIA_STORED = "[وسيط غير متاح]";

/** Sent when the whole message is an unavailable-media marker. */
export const UNAVAILABLE_MEDIA_REPLY =
  "الوسيط إلي بعثتو ما وصلنيش مقروء 🙏\nعاود ابعث الصورة/الملف/الفويس، ولا اكتبلي شنوة فيه ونعاونك.";

/** Appended before the model when a marker came with real text. */
export const UNAVAILABLE_MEDIA_NOTE =
  "[نظام: المرفق في الرسالة ما وصلش مقروء. ما تخمّنش محتواه؛ جاوب على النص الظاهر فقط، واطلب إعادة الإرسال إذا لازم.]";

export interface UnavailableMediaAnalysis {
  /** At least one marker was found. */
  hadPlaceholder: boolean;
  /** Nothing but markers/whitespace remained after stripping. */
  onlyPlaceholder: boolean;
  /** Text with every marker removed and whitespace normalised. */
  text: string;
}

export function analyzeUnavailableMedia(input: string): UnavailableMediaAnalysis {
  const trimmed = input.trim();
  const hadPlaceholder =
    (trimmed.match(BRACKETED)?.length ?? 0) > 0 || (trimmed.match(BARE)?.length ?? 0) > 0;

  const text = trimmed
    .replace(BRACKETED, " ")
    .replace(BARE, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();

  const onlyPlaceholder =
    hadPlaceholder && text.replace(/[^\p{L}\p{N}]+/gu, "").length === 0;

  return { hadPlaceholder, onlyPlaceholder, text };
}

/**
 * A question about a message that never arrived ("ما قبل؟", "نسيت؟").
 * Used by the prompt to forbid guessing; deliberately narrow so ordinary
 * small talk is not rewritten.
 */
const UNREAD_MEDIA_QUESTION =
  /(?:ما\s*(?:قبلتش|قبلت|وصلنيش|وصلني|قريتوش|قريت|شفتوش|شفت|سمعتوش|سمعت)|نسيت(?:ني|ها|و)?|ما\s*جاوبتش|علاش\s*ما\s*جاوبتش|didn'?t\s+(?:you\s+)?(?:receive|answer|read)|tu\s+n'?as\s+pas\s+(?:reçu|repondu|répondu))/i;

export function isUnreadMediaQuestion(text: string): boolean {
  return UNREAD_MEDIA_QUESTION.test(text);
}
