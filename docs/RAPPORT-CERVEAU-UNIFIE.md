# تقرير توحيد «العقل» في Sahbi (SAHBI-2027)

التاريخ: 2026-12-12
الفرع: `SAHBI-2027` (مستودع Git محلي)
آخر commits:
- `c66dd50` — خط الأساس النظيف
- `68cafba` — المرحلة 1: سجل الأفعال + السياق الموحد + ترحيل `discuss`
- `cf11a76` — المراحل 2–4: العقل الواحد + الموافقات + طابور الخلفية + debounce + retention

---

## 1) التغييرات المعمارية

### قبل
```
واتساب → Meta → /api/whatsapp/webhook
                     ├─ fastReply: Gemini بلا أدوات، ذاكرة data/discuss/<phone>.md
                     └─ OpenBot agent: أدوات لكن سياق مشترك يُمسح قبل كل رسالة (withAgentLock + clearContext)
```
النتيجة: «حائط» — الرد السريع لا يعرف ما نُفّذ، والوكيل ينسى السياق، والذاكرة في ملفات محلية.

### بعد
```
واتساب → Meta → /api/whatsapp/webhook
                     ├─ التحقق + claim بمعرّف wa_message_id (idempotent)
                     ├─ debounce 1.5s لدمج الرسائل المتتالية
                     ├─ إشعار قراءة + مؤشر كتابة (يتجدد كل 20s)
                     └─ brainReply: runBrainTurn
                             ├─ سياق موحد: آخر 12 رسالة + تفضيلات + مهام + آخر 5 أفعال + موافقات معلّقة
                             ├─ Gemini native function calling
                             ├─ تنفيذ الأدوات داخلياً (executeBrainTool) بهوية من الخادم
                             ├─ الأفعال الحقيقية → action_logs
                             └─ الأفعال الحساسة → action_approvals (بانتظار «أكد»)
```
الملفات الجديدة:
- `src/brain/index.ts` — حلقة العقل (`runBrainTurn`)، حد أقصى 4 جولات و8 استدعاءات أدوات.
- `src/brain/tools.ts` — سجل الأدوات الداخلية، تجريد `phone` من مخططات Gemini، بوابة الموافقات، وكتابة سجل الأفعال.
- `src/lib/actions/ledger.ts` — قراءة/كتابة `action_logs`.
- `src/lib/context/builder.ts` + `supabase-store.ts` — بناء السياق الموحد من Supabase فقط.
- `src/jobs/background-executor.ts` — تنفيذ `background_task` و`messages_retention`.
- `src/jobs/retention.ts` — تقليم الرسائل إلى آخر 30 لكل مستخدم.
- `scripts/migrate-discuss-to-supabase.mjs` — ترحيل لمرة واحدة من الملفات المحلية.

الملفات المحذوفة:
- `src/whatsapp/discuss.ts` واختباره (ذاكرة الملفات المحلية).
- `withAgentLock` و`resetAgentContext` و`clearContext` من المسار الرئيسي.
- حقن `userContext`/`rememberExchange` لم يبقَ في المسار الرئيسي (مسار OpenBot أصبح احتياطياً فقط عند غياب العقل).

---

## 2) تغييرات قاعدة البيانات

### جدول جديد: `public.action_logs` (migration `0021_action_logs.sql`)
| العمود | النوع | الدور |
|---|---|---|
| `id` | uuid PK | — |
| `user_id` | uuid → users | عزل صارم لكل مستخدم |
| `kind` | text | email/page/task/app_execute... |
| `status` | text | pending/completed/failed/cancelled |
| `summary` | text | سطر عربي يُحقن في سياق الجولة القادمة |
| `tool`, `payload`, `result`, `error` | — | أثر تدقيقي حقيقي |
| `approval_id` | uuid → action_approvals | ربط التنفيذ بالموافقة |
| `trace_id`, `created_at`, `completed_at` | — | تتبع وزمن |

الفهارس:
- `action_logs_user_id_created_at_idx (user_id, created_at desc)` — مسار السياق الساخن.
- `action_logs_status_created_at_idx (status, created_at)` — كنس المعلّق.
- RLS مفعّل بلا سياسات: service-role فقط.

### تعديل `scheduled_jobs`
أُضيفت الأنواع `background_task` و`messages_retention` إلى قيد `scheduled_jobs_kind_check` بدون إعادة إنشاء الجدول.

### فهارس موجودة ومؤكدة
- `messages_user_id_created_at_idx (user_id, created_at desc)` من `0001_init.sql` — مطابق للمطلوب.

### ترحيل البيانات
- قُرئت 5 ملفات من `page web Sahbi New/data/discuss` (148 جولة).
- تم إدخال 148 صفاً إلى `messages` بعلامة `model='discuss-migration'` و`trace_id='discuss-migration'` (بدون تكرار عبر مفتاح الوقت+الدور+المحتوى).
- المشروع الجديد لا يحتوي على `data/discuss` إطلاقاً، ولا أي مرجع برمجي لـ `whatsapp/discuss`.

### سياسة الاحتفاظ
- قبل: 1168 رسالة، مستخدم واحد بـ 851 رسالة.
- بعد التطبيق: 155 رسالة، والحد الأقصى 30 لكل مستخدم.
- التنفيذ: عند تسجيل كل رسالة (سريع، best-effort) + وظيفة `messages_retention` في طابور الخلفية.

---

## 3) سجل الفحص المزدوج (بوابة مزدوجة لكل مرحلة)

### المرحلة 1 — سجل الأفعال + السياق الموحد + إزالة ذاكرة الملفات
**الفحص الذاتي**
- `npm run typecheck` → نجاح.
- `npm run build` → نجاح (21 مساراً).
- `npm test` → 293/293 في 48 ملفاً.
- اختبار وظيفي حقيقي على Supabase: إدخال صف في `action_logs` ثم قراءته (آخر 5) ثم حذفه → `insert: ok` / `read last 5: 1` / `cleanup: ok`؛ وإدخال `scheduled_jobs.kind='background_task'` → `ok`.
- تطبيق migration `0021` من محرر SQL في لوحة Supabase → `Success. No rows returned`.

**فحص التكامل التراكمي**
- إعادة تشغيل كل الاختبارات بعد الترحيل: 293/293.
- إصلاح تعارض واحد: اختبار `discuss` كان يعتمد على توقيت الملف؛ أُعيد تشغيله منفرداً فنجح، ثم حُذف مع الوحدة في المرحلة 2.

### المرحلة 2 — العقل الواحد + function calling
**الفحص الذاتي**
- `tsc --noEmit` → نجاح.
- `npm test` → 299/299 (إضافة 6 اختبارات لحلقة العقل + مخططات الأدوات).
- اختبار حي مع Gemini الحقيقي: `tools: [sahbi_get_user_context]` → الموديل استدعى الأداة فعلاً، واستلم نتيجتها، وأجاب بالدارجة.
- إصلاح خطأين حقيقيين كشفهما الاختبار الحي:
  1. رفض Gemini لحقل `additionalProperties` → تنقية مخططات الأدوات.
  2. اشتراط `thoughtSignature` في Gemini 3 عند إعادة إرسال `functionCall` → حفظ التوقيع وإعادته (بدونه HTTP 400).

**فحص التكامل التراكمي**
- كل الاختبارات + اختبار المرحلة 1 بعد الدمج: 299/299.
- المسار الرئيسي أصبح `brainReply` فقط؛ عند فشله يرد اعتذاراً صادقاً ولا يتحول إلى وكيل مشترك.

### المرحلة 3 — الموافقات وسجل الأفعال
**الفحص الذاتي**
- اختبار حي: `sahbi_app_execute` → لا تنفيذ، إنشاء `action_approvals` بحالة `pending` + صف `action_logs` بحالة `pending`، والموديل يطلب «أكد».
- تأكيد «أكد» في الراوت: `findPending` → `resolve(approved)` → تنفيذ `sahbi_app_execute(confirm=true)` → تحديث صف السجل المعلّق إلى `completed`/`failed` (بدون تكرار).
- تدفق البريد الحقيقي (Gmail/Composio) بقي كما هو مع تسجيل فعل حقيقي أو فشل حقيقي.

**فحص التكامل التراكمي**
- 301/301 اختباراً بعد إضافة اختبارات الموافقات؛ لا تعارض مع تدفق البريد أو الحذف.

### المرحلة 4 + المتطلبات الإضافية — طابور الخلفية + dedupe/debounce/قراءة/كتابة/retention
**الفحص الذاتي**
- اختبار حي للطابور: إدخال `messages_retention` في `scheduled_jobs` → `runDueJobs` استلمها ونفّذها → الحالة `done` → حُذف الصف.
- retention: `{ scanned: 9, removed: 821 }` في التشغيل الأول، ثم `removed: 0` (مستقر).
- debounce: اختبار «رسالة أقدم + رسالة أحدث» → الأقدم تُتخطى (`done` بدون رد)، والأحدث ترد عبر العقل → لا رد مزدوج ولا فقدان نص.
- dedupe: `inbound.claim` + `upsert` على `wa_message_id` (قائم ومُختبر).
- إشعار القراءة + مؤشر الكتابة قبل نداء الموديل (قائم ومُختبر، تجديد كل 20s).

**فحص التكامل التراكمي النهائي**
- `npm run typecheck` → نجاح.
- `npm run lint` → 0 أخطاء، تحذير واحد قديم في `cloudflare/pages-worker`.
- `npm test` → **301/301** (5 اختبارات حية متخطاة عمداً بدون `SAHBI_LIVE=1`).
- `npm run build` → نجاح.
- `SAHBI_LIVE=1 npx vitest run src/brain/__tests__/live.test.ts` → **5/5** ضد Gemini وSupabase الحقيقيين.

---

## 4) الإثباتات المطلوبة

### أ) كل فعل حقيقي مسجّل ويظهر في الجولة القادمة (لا إنكار ولا اختلاق)
- الكتابة: `recordAction` داخل `executeBrainTool` لكل أداة ذات أثر (`task_create`, `page_publish`, `app_execute`...).
- القراءة: `buildTurnContext` يجلب آخر 5 أفعال ويصيغها في `formatDurableBlock` تحت «آخر الأفعال الحقيقية المنفذة».
- دليل حي: بعد `sahbi_task_create` بعنوان اختباري، احتوى `durable` على نفس العنوان (اختبار «logs a real action and resurfaces it»).
- الأفعال القرائية (context/task_list/search) لا تُسجّل، حتى لا تلوّث السجل بصفوف «فشل» وهمية.

### ب) الموافقات مفروضة قبل الأفعال الحساسة
- `CONFIRM_REQUIRED = { sahbi_app_execute }` → لا تنفيذ، بل `action_approvals` + رد يطلب تأكيداً.
- التنفيذ لا يحدث إلا في فرع «أكد» الصريح في الراوت، وبعد `resolve(approved)`.
- البريد يمر بنفس النمط: معاينة → صف معلّق (10 دقائق) → تنفيذ فقط بعد «أكد» → فحص نتيجة Composio الحقيقية.

### ج) مسار موحّد واحد
- `brainReply` هو المسار الرئيسي في `src/whatsapp/webhook.ts`.
- لا `fastReply`، لا `withAgentLock`، لا `resetAgentContext`، لا `data/discuss`.
- بحث آلي في الكود: `no references left`.
- سياق كل مستخدم يأتي من `messages` مربوطاً بـ `user_id` المشتق من الهاتف في الخادم؛ مخططات الأدوات لا تحتوي `phone` إطلاقاً (اختبار يتحقق من ذلك).

### د) الملفات المحلية اختفت والبيانات رُحّلت
- `src/whatsapp/discuss.ts` واختباره: محذوفان.
- `data/discuss` غير موجود في المشروع الجديد.
- 148 جولة رُحّلت إلى `messages` (تشغيل `--apply`)، والمصدر القديم `page web Sahbi New` لم يُمسّ.
- ملاحظة: إعادة تشغيل سكربت الترحيل بعد retention قد تعيد صفوفاً قديمة؛ لذلك هو **تشغيل لمرة واحدة** موثّق.

---

## 5) حالة المشروع والحدود المعروفة
- كل شيء محلي ومُختبر؛ **لا نشر ولا إطلاق** بدون معاينة وموافقة المستخدم.
- التحقق النهائي عبر واتساب الحقيقي يتطلب بقاء النفق `bot.sahbi.tn` والخادم المحلي يعملان.
- `sahbi.tn` مستضاف ثابتاً ولا يشغّل API؛ الـ webhook يعمل عبر النفق لا عبر الموقع.
- تدوير الأسرار المكشوفة سابقاً ما زال مطلوباً (لا تُشارك الملف المذكور).
- تكامل Canva المباشر غير المستعمل ما زال قراراً معلّقاً (إبقاء أو حذف).
