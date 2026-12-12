/**
 * Removes the reflexive closing question that makes an assistant feel like
 * a machine ("تحب نعاونك في حاجة أخرى؟", "شنوة تحب نعملك اليوم؟", "Kifech
 * najem n3awnek lyom?"). Prompt instructions alone are not reliable, so the
 * final text is cleaned deterministically before it is sent.
 *
 * Only a TRAILING question is removed, only when it is one of those generic
 * offers, and never when nothing else would remain.
 */

// Generic offers only. A precise question ("تحب نكتبها بالعربية ولا
// بالفرنسية؟"، "وقتاش تحب نذكّرك؟") is useful and must survive.
const PRESSURE =
  /(نعاونك|حاجة\s*أخرى|حاجة\s*اخرى|موضوع\s*آخر|موضوع\s*اخر|نزيدو|نكملو|anything else|another topic|help you|kifech|kifach|n3awnek|شنوة\s*تحب\s*نعمل|شنو\s*تحب\s*نعمل|شنية\s*تحب\s*نعمل)/i;

/** Last sentence when it ends with a question mark. */
function trailingQuestion(text: string): { before: string; question: string } | null {
  const match = /^(.*?)([^.!؟?\n]*[؟?])\s*$/s.exec(text);
  if (!match) return null;
  const question = (match[2] ?? "").trim();
  if (question.length === 0) return null;
  return { before: (match[1] ?? "").trimEnd(), question };
}

export function stripClosingPressure(reply: string): string {
  let current = reply.trim();
  // At most two trailing offers, so a double question is cleaned too.
  for (let i = 0; i < 2; i++) {
    const trailing = trailingQuestion(current);
    if (!trailing) break;
    if (!PRESSURE.test(trailing.question)) break;
    const before = trailing.before.replace(/[\s،,:؛-]+$/, "").trim();
    // Keep the question when it is all we have.
    if (before.replace(/[^A-Za-z0-9\u0600-\u06FF]/g, "").length < 3) break;
    current = before;
  }
  return current;
}
