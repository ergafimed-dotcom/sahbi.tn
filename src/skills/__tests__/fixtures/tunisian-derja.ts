import type { SkillId } from "../../types";

export interface TunisianDerjaCase {
  text: string;
  skill: SkillId;
}

export const TUNISIAN_DERJA_ROUTING_CASES: readonly TunisianDerjaCase[] = [
  { text: "شنوة نعمل باش نخلّص فاتورة الضو متاع STEG؟", skill: "bills" },
  { text: "عندي ميزانية 1200 دينار، كيفاش نوزّعهم؟", skill: "money" },
  { text: "بغيت نجدد جواز السفر قبل السفر", skill: "admin" },
  { text: "اكتبلي CV بسيط بالدارجة التونسية", skill: "work-study" },
  { text: "وصلني رابط مشبوه وطلبوني كود OTP", skill: "trust-safety" },
  { text: "نظّملي يومي، مشغول برشا وما نلحقش", skill: "day-planning" },
  { text: "قصّرلي هذا النص لرسالة واتساب", skill: "task-craft" },
  { text: "محتار بين زوز خدمات، اكتبلي رسالة للمدير", skill: "quick-decisions" },
  { text: "عندي امتحان باك، كيفاش نراجع ونلخّص؟", skill: "study-summary" },
  { text: "قاعد نتششت وضايقني الضغط، ما نجمش نركز", skill: "calm-focus" },
  { text: "أمي عندها موعد توّة، ذكّرني قبلو", skill: "family-daily" },
  { text: "3aslema, chnowa n3emel bach nkhalles faktora STEG?", skill: "bills" },
];
