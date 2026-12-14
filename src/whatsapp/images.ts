/**
 * Detects image-generation requests in plain WhatsApp text
 * ("اصنع لي صورة قطة", "draw me a sunset", "génère une image de mer")
 * and extracts the description to draw.
 */

export type ImageIntent =
  | { kind: "generate"; prompt: string }
  /** The user asked for an image but gave no description. */
  | { kind: "needs_prompt" };

const IMAGE_WORD =
  /(صورة|صوره|تصويرة|تصويره|تصاور|تصاوير|تسويرة|رسمة|رسمه|\bimage\b|\bphoto\b|\bpicture\b|\bdessin\b)/i;
const DRAW_VERB = /(ارسم|ارسمل|نرسم|ترسم|\bdessine\b|\bdraw\b)/i;
const MAKE_VERB =
  /(اصنع|اعمل|نعمل|تعمل[ي]?|نصنع|تصنع|انشئ|انشاء|انشا|ولّد|ولد|حضّر|حضر|\bgenerate\b|\bcreate\b|\bmake\b|\bg[ée]n[èe]re\b)/i;
const SEND_ME_VERB = /صور\s*لي/;

/** Questions about images are answered in chat, not drawn. */
const QUESTION_START =
  /^(كيف|كيفاش|علاش|شنوة|واش|فاش|قداش|comment|pourquoi|quoi|how|why|what)(?=\s|$|[؟?!.])/i;

/** Removes the request wording so only the description remains. */
function extractPrompt(text: string): string {
  return text
    .replace(/[؟?!.]+/g, " ")
    .replace(/(^|\s)(من فضلك|\bsvp\b|\bplease\b|لي|ليا|\bme\b|\bmoi\b|\bya\b)(?=\s|$)/gi, " ")
    .replace(/(اصنع|اعمل|نعمل|تعمل[ي]?|نصنع|تصنع|انشئ|انشاء|انشا|ولّد|ولد|حضّر|حضر|ارسم|ارسمل|نرسم|ترسم)(لي)?/g, " ")
    .replace(/تنجم(?:ي)?/g, " ")
    .replace(/(\bgenerate|\bcreate|\bmake|\bg[ée]n[èe]re|\bdessine|\bdraw)(\s+me)?/gi, " ")
    .replace(/(صورة|صوره|تصويرة|تصويره|تصاور|تصاوير|تسويرة|رسمة|رسمه|\bimage\b|\bphoto\b|\bpicture\b|\bdessin\b)/gi, " ")
    .replace(/صور(\s*لي)?/g, " ")
    // French/English filler articles left by "une image de mer" -> "mer".
    .replace(/(^|\s)(un|une|le|la|les|du|de|des|a|an)(?=\s|$)/gi, " ")
    // "حضّرلي" -> the verb removal can leave a leading "لي" behind.
    .replace(/^(?:لي|ليا)\s+/i, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Finds the best direct image URL in a text (markdown links included).
 * Agents sometimes write `[truncated](full)`: every candidate is cleaned
 * and the longest one wins, which is the real downloadable URL.
 */
export function findImageUrl(text: string): string | null {
  const pattern = /https?:\/\/[^\s)\]"'<>]+\.(?:png|jpe?g|webp|gif)(?:\?[^\s)\]"'<>]*)?/gi;
  const candidates: string[] = [];
  for (const match of text.matchAll(pattern)) {
    // The URL may be HTML-escaped or followed by sentence punctuation;
    // both break the signed query, so clean them before comparing.
    candidates.push(match[0].replace(/&amp;/g, "&").replace(/[.,;:!?]+$/, ""));
  }
  if (candidates.length === 0) return null;
  return candidates.sort((a, b) => b.length - a.length)[0] ?? null;
}

/** HD / high-resolution wording: a paid perk, standard images stay Free. */
const HD_REQUEST =
  /(\bhd\b|\b4k\b|\b1080p\b|haute\s*r[ée]solution|high[\s-]*res(?:olution)?|جودة\s*عالية|عالية\s*الدق[ةه]|دق[ةه]\s*عالية)/i;

export function wantsHighResolution(text: string): boolean {
  return HD_REQUEST.test(text);
}

/** Returns the image request in `text`, or null when it is ordinary chat. */
export function parseImageRequest(text: string): ImageIntent | null {
  const trimmed = text.trim();
  if (QUESTION_START.test(trimmed)) return null;

  const wants =
    DRAW_VERB.test(trimmed) ||
    (IMAGE_WORD.test(trimmed) && (MAKE_VERB.test(trimmed) || SEND_ME_VERB.test(trimmed)));
  if (!wants) return null;

  const prompt = extractPrompt(trimmed);
  if (prompt.length < 2) return { kind: "needs_prompt" };
  return { kind: "generate", prompt: prompt.slice(0, 500) };
}
