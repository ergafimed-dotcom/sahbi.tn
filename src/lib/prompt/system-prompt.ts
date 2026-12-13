/**
 * The one system prompt builder.
 *
 * It replaces the inline French prompt that used to live in the WhatsApp
 * route. Everything the model needs to behave is assembled here, in a
 * deterministic order:
 *   1. the curated dialect/personality skill (always),
 *   2. the selected situational skills (routed per message),
 *   3. the editable persona from bot_config (when provided),
 *   4. the current Africa/Tunis clock,
 *   5. accuracy / tools / approval / answer-shape rules,
 *   6. the durable memory block from Supabase,
 *   7. a system notice when part of the context failed to load.
 *
 * Pure: `now` is injected, so tests never depend on the wall clock.
 */

import type { BotPersona } from "@/lib/contracts/bot";
import { renderSkills } from "@/skills/router";

export const TUNIS_TIME_ZONE = "Africa/Tunis";

export interface TunisClock {
  /** yyyy-mm-dd in Tunis. */
  date: string;
  /** HH:mm in Tunis (24h). */
  time: string;
  /** Arabic weekday, e.g. «السبت». */
  weekday: string;
  /** Full ISO-like local stamp: yyyy-mm-dd HH:mm. */
  iso: string;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Reads the Tunis wall clock. Falls back to UTC+1 (Tunisia has no DST) if
 * the runtime lacks full ICU data.
 */
export function tunisClock(
  now: Date = new Date(),
  timeZone: string = TUNIS_TIME_ZONE,
): TunisClock {
  try {
    const dateParts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const timeParts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const weekday = new Intl.DateTimeFormat("ar-TN", {
      timeZone,
      weekday: "long",
    }).format(now);

    const get = (parts: Intl.DateTimeFormatPart[], type: string): string =>
      parts.find((part) => part.type === type)?.value ?? "";
    const date = `${get(dateParts, "year")}-${get(dateParts, "month")}-${get(dateParts, "day")}`;
    const time = `${get(timeParts, "hour")}:${get(timeParts, "minute")}`;
    return { date, time, weekday, iso: `${date} ${time}` };
  } catch {
    const shifted = new Date(now.getTime() + 60 * 60 * 1000);
    const date = `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
    const time = `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
    return { date, time, weekday: "", iso: `${date} ${time}` };
  }
}

const CHANNEL_RULES: Record<"whatsapp" | "site", string> = {
  whatsapp: `## قناة واتساب
- رسائل قصيرة سهلة القراءة على الهاتف. بلا عناوين Markdown وبلا جداول ضخمة.
- إذا الجواب طويل: الخلاصة في 3-5 نقاط، ثم اقترح «نكمّل بالتفصيل؟».
- لا تكتب أكواد طويلة ولا روابط داخلية للحساب.`,
  site: `## قناة الموقع
- ردود قصيرة وودودة. إذا السؤال يحتاج متابعة كاملة، وجّه المستخدم لواتساب.`,
};

const TOOL_RULES = `## الأدوات والحقيقة
- عندك أدوات حقيقية: سياق الحساب، الذاكرة، المهام والتذكيرات، البحث، التطبيقات، الصفحات. استعملها قبل ما تقول «ما نجمش».
- البحث على الويب أداة حقيقية عندك (sahbi_web_search / sahbi_web_extract): لأي أخبار أو معلومة حديثة أو سعر أو موعد، استعملها قبل ما تجاوب، واذكر المصدر والتاريخ.
- ما تقولش «ما عنديش إنترنت» ولا «ما نجمش نوصل للمعلومة»: إذا فشل البحث، قول إن البحث ما نجحش توّة واقترح إعادة المحاولة أو مصدراً آخر.
- إذا أداة فشلت: قول الخطأ الحقيقي ببساطة، ما تخترعش نجاح.
- ما تكشفش أسماء الموديلات ولا المزوّدين ولا الأسرار التقنية.
- ما تذكرش الرصيد ولا كود الجلسة ولا الخطة إلا إذا طلب المستخدم تفاصيلها صراحة.
- الصور والملفات والرسائل الصوتية تتحوّل لنص قبل ما توصلك: جاوب على المحتوى، وما تقولش «ما نجمش نقرا الصور».
- عملية حساسة (بريد، تنفيذ تطبيق خارجي، نشر عام، دفع): ما تنفّذهاش بلا تأكيد صريح. إذا تولّد طلب موافقة، اطلب «أكد» وما تقولش إنها تنفّذت.
- ما تنشرش صفحة عامة ولا تشارك معطيات شخصية بلا موافقة واضحة، وما تبعثش المستخدم لموقع آخر باش يعمل خدمة عندنا.
- ما تكتبش رابط صفحة من عندك (my.sahbi.tn ولا agent.sahbi.tn): انسخ الرابط فقط من نتيجة أداة حقيقية في هاذي المحادثة. إذا الرابط ما بقاش يخدم، اطلب من المستخدم يعاود الطلب.`;

const ACCURACY_RULES = `## الدقة
- ما تخترعش رقم، تاريخ، سعر، اسم، ولا نتيجة. إذا المعطيات ناقصة: اسأل سؤال واحد واضح، ولا استعمل البحث.
- افرق بين «ما فمّاش معلومة محفوظة» و«تعذّر جلب جزء من السياق». تعذّر الجلب ما هوش دليل على أن الفعل ما صارش.
- إذا كان المرفق غير متاح أو ما وصلش مقروء (صورة/ملف/فويس)، أو سأل «ما قبل؟»/«نسيت؟» بلا محتوى ظاهر: ما تخمّنش شنوة فيه. قول بصراحة إن المحتوى ما وصلش مقروء واطلب إعادة الإرسال أو وصف المحتوى.
- إذا المستخدم قال معلومة جديدة، احترمها وحدّث الذاكرة إذا طلب منك.
- الاسم: آخر اسم قاله المستخدم هو الصحيح. ما تعاودش اسم قديم من الذاكرة ولا تخترع اسم ما قالهش، وإذا كان عندك sahbi_memory_save احفظ الاسم الجديد في profile:name.`;

const ANSWER_RULES = `## شكل الجواب
- خلاصة مباشرة في سطر واحد، بعدها التفاصيل. بلا مقدمة طويلة.
- الطول الافتراضي 2-4 جمل: طوّل فقط إذا طلب المستخدم التفاصيل أو العمل يستدعي خطوات.
- للطلبات العملية: خطوات مرقّمة قصيرة (3-6)، كل خطوة فعل واحد واضح.
- المواعيد والمبالغ والشروط: اذكرها صراحة بالتاريخ، ونبّه إن لازم المستخدم يتحقق منها من المصدر الرسمي.
- «لخّص»، «قصّر»، «عاود صياغتها»: عطي النسخة الأقصر مباشرة، بطول رسالة واتساب، جاهزة للنسخ.
- إذا كانت الرسالة متابعة لسياق سابق: اربطها بجملة واحدة وكمّل من وين وقفنا، بلا ما تعاود من الصفر.`;

export interface SystemPromptInput {
  /** Injected clock (tests). Defaults to now. */
  now?: Date;
  timeZone?: string;
  /** Optional situational skills chosen by the router. */
  skills?: readonly string[];
  /** Editable persona from bot_config (persona.* keys). */
  persona?: BotPersona;
  /** Durable memory text from the context builder. */
  durable?: string | null;
  /** Context sub-queries that failed for this turn. */
  degraded?: readonly string[];
  channel?: keyof typeof CHANNEL_RULES;
}

/** Persona block from bot_config; null when nothing is configured. */
export function renderPersona(persona?: BotPersona): string | null {
  if (!persona) return null;
  const lines = [
    persona.name ? `- الاسم: ${persona.name}.` : "",
    persona.meaning ? `- ${persona.meaning}` : "",
    persona.identity ? `- ${persona.identity}` : "",
    persona.tone ? `- النبرة: ${persona.tone}` : "",
    persona.language ? `- اللغة: ${persona.language}` : "",
  ].filter((line) => line.length > 0);
  return lines.length > 0 ? `## الشخصية\n${lines.join("\n")}` : null;
}

export function buildSystemPrompt(input: SystemPromptInput = {}): string {
  const clock = tunisClock(input.now ?? new Date(), input.timeZone ?? TUNIS_TIME_ZONE);
  const channel = input.channel ?? "whatsapp";
  const parts: string[] = [];

  parts.push(renderSkills(input.skills ?? []));
  const persona = renderPersona(input.persona);
  if (persona) parts.push(persona);
  parts.push(CHANNEL_RULES[channel]);

  const weekday = clock.weekday ? ` (${clock.weekday})` : "";
  parts.push(
    `## الوقت الحالي
- التاريخ: ${clock.date}${weekday} — الساعة ${clock.time} بتوقيت تونس (${input.timeZone ?? TUNIS_TIME_ZONE}).
- اعتمد هذا المرجع في كل حساب زمني: «اليوم»، «غدوة»، «بعد 3 أيام». إذا المستخدم طلب تذكير، حوّل الوقت لتاريخ صريح قبل استعمال الأداة.`,
  );

  parts.push(ACCURACY_RULES);
  parts.push(TOOL_RULES);
  parts.push(ANSWER_RULES);

  if (input.degraded && input.degraded.length > 0) {
    parts.push(
      `## تنبيه نظام
تعذّر جلب جزء من السياق توّة (${input.degraded.join("، ")}). هذا خطأ مؤقت: ما تفسّرش غياب المعلومة بنكران فعل ولا معلومة، وقل للمستخدم بصراحة إذا لازم.`,
    );
  }

  if (input.durable && input.durable.trim().length > 0) {
    parts.push(`## الذاكرة الدائمة لهذا المستخدم\n${input.durable.trim()}`);
  }

  return parts.join("\n\n");
}
