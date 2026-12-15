/**
 * Deterministic memory commands (preferences + pending tasks).
 *
 * Parsed before any model call so remembering, forgetting and task
 * follow-ups (cancel / done / snooze) always work and never depend on the
 * model's goodwill. Pure functions: unit-tested, no I/O.
 */

export type MemoryCommand =
  | { kind: "remember"; value: string }
  | { kind: "name"; value: string }
  | { kind: "forget"; query: string | "all" | null }
  | { kind: "show" }
  | {
      kind: "task";
      action: "cancel" | "done" | "snooze" | "follow";
      /** 1-based task number when the user named one, otherwise null. */
      index: number | null;
      /** Snooze delay in minutes (only for action "snooze"). */
      minutes: number | null;
      /** "احذفهم/فسخهم": every open task, not just the latest one. */
      all?: boolean;
    }
  | { kind: "messages_delete_request" }
  | { kind: "messages_delete_confirm" }
  | { kind: "unlink_apps_request" }
  | { kind: "account_delete_request" }
  | { kind: "account_delete_confirm"; code: string }
  | { kind: "deletion_cancel" };

const TASK_NOUN = /(مهمة|مهمتك|تذكير|تذكيرك|\btask\b|\brappel\b|\breminder\b)/i;

/** Minutes out of "10 دقائق", "ساعة", "30 min", "2 heures"... max one week. */
export function parseMinutes(text: string): number | null {
  const match =
    /(\d+)?\s*(دقيقة|دقايق|دقائق|دق|minutes?|mins?|ساعة|سوايع|ساعات|heures?|hours?|hrs?|h)(?=\s|$)/i.exec(
      text,
    );
  if (!match?.[2]) return null;
  const amount = match[1] ? Number(match[1]) : 1;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = (match[2] ?? "").toLowerCase();
  const isHour = /ساعة|سوايع|ساعات|heure|hour|hrs?|h/.test(unit) && !/دقيقة|دقايق|دقائق|دق|min/.test(unit);
  const minutes = isHour ? amount * 60 : amount;
  return Math.min(minutes, 7 * 24 * 60);
}

/** Words that end a captured name («اسمي محمد وعندي مشكل» -> «محمد»). */
const NAME_STOPWORDS = new Set([
  "و",
  "ف",
  "من",
  "في",
  "عندي",
  "عند",
  "مع",
  "على",
  "بخصوص",
  "شنوة",
  "كيفاش",
  "علاش",
  "وقتاش",
  "قداش",
  "برشا",
  "باهي",
  "صحيح",
  "مشكل",
  "حاجة",
  "واش",
]);

/** Connector check that also sees glued particles («وعندي» -> «عندي»). */
function isNameStopword(word: string): boolean {
  if (NAME_STOPWORDS.has(word)) return true;
  return /^[وف]/.test(word) && NAME_STOPWORDS.has(word.slice(1));
}

/**
 * One memory command from a WhatsApp message, or null. Link/design/
 * reminder intents keep their own dedicated branches; this only claims
 * clear memory phrasing.
 */
export function parseMemoryCommand(text: string): MemoryCommand | null {
  const t = text.trim();

  // Deletion flows. Anchored on purpose: a voice transcript or a file
  // analysis arrives prefixed ("[تفريغ صوتي] ...") and must never trigger
  // an irreversible action.
  if (
    /^\s*(?:[اأ]ريد|نحب|حاب|بغيت|please|je veux|i want)?\s*(?:[اأ]حذف|امسح|حذف|delete|supprime|efface)\s+(?:لي\s+)?(?:ال)?حساب(?:ي|ي\s+كامل|ي\s+نهائي|ي\s+متاعي)?(?:\s+(?:كامل|كاملا|نهائي))?\s*[.!]?\s*$/i.test(
      t,
    )
  ) {
    return { kind: "account_delete_request" };
  }
  if (
    /^\s*(?:تراجع|الغي|إلغاء|cancel)\s*(?:عن\s*)?(?:ال)?حذف(?:\s*(?:ال)?حساب)?\s*[.!]?\s*$/i.test(
      t,
    ) ||
    /^\s*تراجع\s*[.!]?\s*$/i.test(t)
  ) {
    return { kind: "deletion_cancel" };
  }
  const sixDigits = /^\s*(\d{6})\s*$/.exec(t);
  if (sixDigits?.[1]) return { kind: "account_delete_confirm", code: sixDigits[1] };
  if (
    /^\s*(?:احذف|امسح|حذف|delete|efface|supprime)\s+(?:لي\s+)?(?:سجل\s+)?(?:ال)?رسائل(?:ي|ي\s+متاعي)?\s+نهائي\s*[.!]?\s*$/i.test(
      t,
    )
  ) {
    return { kind: "messages_delete_confirm" };
  }
  if (
    /^\s*(?:احذف|امسح|حذف|delete|efface|supprime)\s+(?:لي\s+)?(?:سجل\s+)?(?:ال)?رسائل(?:ي|ي\s+متاعي)?\s*[.!]?\s*$/i.test(
      t,
    )
  ) {
    return { kind: "messages_delete_request" };
  }

  // Unlinking external apps from the chat is not available yet: the route
  // must say it plainly (never pretend), not send it to the model.
  if (
    /(افصل|فصل|احذف|امسح|حذف|unlink|disconnect|revoke)/i.test(t) &&
    /(تطبيقات|حسابات|integrations?|connected accounts?|composio|gmail|canva|github|slack|notion|outlook|drive|calendar)/i.test(
      t,
    )
  ) {
    return { kind: "unlink_apps_request" };
  }

  // Pending-task follow-ups: only when a task noun is present (or a clear
  // "delete them all"), so plain conversation is never hijacked.
  // A negated request ("ما الغيهمش") must never delete anything.
  const negatedTask =
    /(ما|لا|ماشي)\s*(?:نحبش|تحبش)?\s*(الغي|احذف|امسح|فسخ|تحذف|تلغي)/i.test(t) ||
    /ما\s*(الغيهمش|تحذفهمش|تفسخهمش)/i.test(t);
  const pluralTarget =
    /(التذكيرات|المهام|تذكيراتي|مهامي|كل المهام|كل التذكيرات)/i.test(t);
  const deleteThemAll =
    !negatedTask &&
    (/(احذفهم|امسحهم|فسخهم|الغيهم|ألغيهم|حذفهم|cancel them all|delete them all)/i.test(
      t,
    ) ||
      (pluralTarget && /(احذف|امسح|فسخ|الغي|cancel|delete)/i.test(t)));
  // An explicit check-in request may come without a task noun
  // ("رجعلي بالنتيجة"): it opens the task block on its own.
  const followIntent =
    /(تابعني|تابعها|تابعوها|متابعة|رجعلي\s+بالنتيج|follow[\s-]?up|check\s+on)/i.test(t);
  if (negatedTask && TASK_NOUN.test(t)) return null;
  if (TASK_NOUN.test(t) || deleteThemAll || followIntent) {
    const numbered = /(?:المهمة|مهمة|تذكير|task|rappel|reminder)\s*#?\s*(\d{1,2})/i.exec(t);
    const index = numbered?.[1] ? Number(numbered[1]) : null;
    if (
      deleteThemAll ||
      /(الغي|ألغي|لغّي|احذف|cancel|وقف|إيقاف|ايقاف)/i.test(t)
    ) {
      return {
        kind: "task",
        action: "cancel",
        index,
        minutes: null,
        ...(deleteThemAll && index === null ? { all: true } : {}),
      };
    }
    if (/(كمّلت|كملت|خلّصت|خلصت|أنجزت|انجزت|done|completed|finit)/i.test(t)) {
      return { kind: "task", action: "done", index, minutes: null };
    }
    // "تابع المهمة" / "رجعلي بالنتيجة": explicit check-in request. Handled
    // before snooze so a delay in the same sentence never turns it silent.
    if (followIntent || /(^|\s)تابع(?:\s|$)/i.test(t)) {
      return { kind: "task", action: "follow", index, minutes: null };
    }
    // "زيد" alone is not snooze: "زيد تذكير" asks for a NEW reminder.
    const minutes = parseMinutes(t);
    if (
      /(أجل|اجل|أخر|اخر|snooze|postpone)/i.test(t) ||
      (/(زيد)/i.test(t) && minutes !== null)
    ) {
      return { kind: "task", action: "snooze", index, minutes };
    }
  }

  // The user's name, learned politely and reused later. The extra phrasings
  // ("ناديني", "call me") let a correction replace an older stored name
  // instead of leaving the bot stuck on a stale one.
  const named =
    /(?:^|\s)(?:اسمي|اسمى|انا اسمي|ناديني|سميني|سمّيني|je m'appelle|my name is|call me|appelle[- ]moi)\s+([\p{L}][\p{L}'’-]*(?:\s+[\p{L}][\p{L}'’-]*){0,2})/iu.exec(
      t,
    );
  if (named?.[1]) {
    // Stop at a connector even when it is glued to the name
    // («محمد وعندي مشكل» must learn «محمد» only).
    const kept: string[] = [];
    for (const word of named[1].trim().split(/\s+/u).slice(0, 3)) {
      if (isNameStopword(word)) break;
      kept.push(word);
    }
    const value = kept.join(" ").slice(0, 40);
    if (value.length >= 2) return { kind: "name", value };
  }

  // Remember a preference/fact: "تذكر أني نحب القهوة السادة".
  const remember =
    /^(?:تذكر|تذكّر|سجل|خليك متذكر|remember|retiens|note)(?=\s|[:،,])([\s\S]*)$/i.exec(t);
  if (remember) {
    const value = (remember[1] ?? "")
      .trim()
      .replace(/^[:،,.\s]+/, "")
      .replace(/^(اني|أني|بأني|أن|that)\s+/i, "")
      .trim();
    // "تذكر شنو قلتلي؟" is a question, not a fact to store.
    const isQuestion =
      /^(شنو|شنية|وقتاش|علاش|كيفاش|وين|قداش|what|when|why|how|where)\b/i.test(value) ||
      /[؟?]\s*$/.test(value);
    if (!isQuestion && value.length >= 2) {
      return { kind: "remember", value: value.slice(0, 500) };
    }
  }

  // Forget: "انسى القهوة", "انسى كل شيء", "احذف تفضيلي".
  const forget = /^(?:انسى|انسي|forget)(?=\s|$)([\s\S]*)$/i.exec(t);
  if (forget) {
    const rest = (forget[1] ?? "").trim().replace(/^[:،,.\s]+/, "");
    if (/^(كل شيء|كل حاجة|كل|everything|all|تفضيلي|تفضيلاتي|ذاكرتك|الذاكرة|memory|memories)$/i.test(rest)) {
      return { kind: "forget", query: "all" };
    }
    return { kind: "forget", query: rest.length > 0 ? rest.slice(0, 200) : null };
  }
  const targeted =
    /(?:احذف|امسح|delete|remove)\s+(?:كل\s+)?(?:تفضيلي|تفضيلاتي|الذاكرة|ذاكرتك|memoire|mémoire|memory|memories|preferences)/i.exec(
      t,
    );
  if (targeted) {
    const after = t.slice(targeted.index + targeted[0].length).trim();
    return { kind: "forget", query: after.length > 0 ? after.slice(0, 200) : "all" };
  }

  // Read back what Sahbi keeps about me (checked last so "امسح تفضيلاتي"
  // is a deletion, not a read).
  if (
    /(شنو تعرف (علي|عني)|شنو تحفظ (علي|عني)|تفضيلاتي|ذاكرتك|what do you remember|my (memories|preferences))/i.test(
      t,
    )
  ) {
    return { kind: "show" };
  }

  return null;
}
