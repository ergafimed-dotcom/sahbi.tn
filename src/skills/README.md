# مهارات صاحبي داخل الكود

هذا المجلد هو المصدر الوحيد للمهارات التي تُحقن فعلياً في عقل واتساب.
المصدر الخام (22 ملف `skill_*.md` + `index.md`) موجود في مجلد OpenBot
الخارجي، وبقي هناك كمرجع بشري. هنا فقط الجزء التشغيلي، مضغوط ومكتوب
للسياق التونسي، بلا جداول بحث ولا مصادر خام.

## البنية

| ملف | الدور |
|---|---|
| `types.ts` | أنواع `Skill` و`SkillId` |
| `catalog.ts` | 8 مهارات مضغوطة (الأساسية + 7 موضوعية) |
| `router.ts` | اختيار 0–2 مهارة حسب كلمات الرسالة + ميزانية أحرف |
| `__tests__/router.test.ts` | اختبار التوجيه والميزانية |

## التوجيه

- `dialect-core` تُحقن دائماً (~2.6k حرف): نحو الدارجة، النبرة، الصدق.
- المهارات الأخرى تُختار فقط إذا طابقت كلماتها الرسالة، بحد أقصى
  `MAX_ROUTED_SKILLS = 2`، وبسقف `SKILL_CHAR_BUDGET = 4600` حرف.
- لا تُحمَّل أي مهارة من القرص وقت التشغيل: كل النصوص داخل `catalog.ts`
  (لا I/O، لا تعطل إذا تغيّر مجلد خارجي).

## ما تم دمجه (22 ملف → 8 مهارات)

| مهارة الكود | ملفات المصدر |
|---|---|
| `dialect-core` | `skill_dialect_tunisian` + شخصية `openbot/skills/sahbi-personality` |
| `bills` | `skill_bills` |
| `money` | `skill_flous_cash_ledger`, `skill_flous_salary`, `skill_flous_diaspora`, `skill_flous_invoice_ttn` |
| `admin` | `skill_admin_diaspora_helper`, `skill_admin_expiry`, `skill_admin_paper_chase`, `skill_admin_translator` |
| `work-study` | `skill_education_bac`, `skill_driving_code`, `skill_work_freelancer`, `skill_work_interview`, `skill_work_job_radar` |
| `family-daily` | `skill_family_group`, `skill_family_occasion`, `skill_health_elderly` |
| `trust-safety` | `skill_trust_privacy`, `skill_trust_scam`, `skill_trust_task_executor` |
| `task-craft` | `skill_trust_task_executor` (جزء التنفيذ) + قواعد التنظيم |

## ما استُبعد ولماذا

- **`skill_voice_dialect_deep`**: بحث ASR ومجموعات بيانات صوتية؛ النسخ
  الصوتي يتم فعلاً عبر Gemini قبل العقل، فحقن أرقام WER لا يفيد الرد.
- **جداول المصادر والتحقق** في كل ملف: مراجع بشرية، تستهلك توكنز وممكن
  تناقض الواقع إذا تغيّرت الأسعار أو القوانين.
- **الأرقام والمواعيد الثابتة** (شرائح STEG، مدد الوثائق، شروط التسجيل،
  مواعيد القنصليات): تبقى تحت قاعدة «تحقّق قبل ما تأكد» + البحث، بدل
  تثبيت رقم قد يقدم.
- **التشخيص الطبي / الفتوى القانونية / الوعود الوظيفية**: خارج نطاق
  المساعد، والمهارة توجّه لمختص بدل التخمين.
- **TEIF / الفاتورة الإلكترونية التفصيلية**: لا توجد أداة إرسال أو ربط
  بالمنصة في التطبيق حالياً؛ ذُكرت فقط كتوجيه عام إن سأل المستخدم.
