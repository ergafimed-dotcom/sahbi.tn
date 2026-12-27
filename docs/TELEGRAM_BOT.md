# Telegram bot Sahbi (canal مجاني)

قناة ثانية مجانية: نفس `Sahbi` يجاوب ويذكّر على Telegram بلا أي فاتورة Meta.
الزر في الموقع يفتح `https://t.me/<bot>?start=sahbi`.

## الطريقة السهلة (بضغطة زر)

1. حطّ `TELEGRAM_BOT_TOKEN=...` في `.env` أو `.env.local` (يكفي التوكن؛ username
   يتبعث تلقائياً من Telegram).
2. شغّل `setup-telegram.cmd` (دبل كليك على Windows) أو `npm run telegram:setup`.

السكريبت (`scripts/telegram-setup.mjs`) يعمل كل شيء وحده:

- يتثبت من التوكن (`getMe`) ويجيب الـusername؛
- يولّد `TELEGRAM_WEBHOOK_SECRET` مرة وحدة ويحفظه في `.env.local`؛
- يدفع `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_BOT_USERNAME`,
  `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` (والمتغيرات الاختيارية الموجودة) إلى
  Vercel Production؛
- يعمل redeploy Production؛
- يسجّل الـwebhook عبر `POST /api/telegram/setup` ويتثبت منه؛
- إذا جدول `telegram_links` موش موجود: ينسخ `0044_telegram_links.sql`
  للـclipboard ويفتح Supabase SQL Editor، تستنى عليك تلصق `Ctrl+V` وتضغط Run.
  (إذا ما نجّمش يفتح المتصفح، استعمل الخطوات اليدوية تحت.)

> السكريبت يحتاج `vercel` CLI مسجّل دخول (هو كذلك عندك). `SAHBI_MCP_SECRET`
> في `.env.local` يستعملو باش يسجّل الـwebhook؛ لازم يطابق اللي في Vercel.

## الخطوات اليدوية (بديل)

## 1. إنشاء البوت

1. في Telegram افتح [@BotFather](https://t.me/BotFather) وأرسل `/newbot`.
2. اختار اسم (مثلا `Sahbi Assistant`) ثم username ينتهي بـ`bot` (مثلا `SahbiTnBot`).
3. خذ **token** اللي يعطيك BotFather.
4. اختيار username عشوائي طويل للـ`TELEGRAM_WEBHOOK_SECRET` (مثلا `openssl rand -hex 32`).

## 2. Supabase

طبّق migrations `supabase/migrations/0044_telegram_links.sql` و
`supabase/migrations/0045_telegram_link_codes.sql` (SQL Editor) — تصنع جدولي
`telegram_links` (chat_id ↔ user_id/phone) و`telegram_link_codes` (كود ربط لمرة وحدة)
مع RLS.

## 3. متغيرات البيئة (Vercel Production)

| المتغير | القيمة |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | token من BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | سر عشوائي طويل |
| `TELEGRAM_BOT_USERNAME` | username البوت بلا `@` (مثلا `SahbiTnBot`) |
| `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` | نفس القيمة (باش يبان الزر) |
| `TELEGRAM_WEBHOOK_BASE_URL` | اختياري؛ افتراضياً `VERCEL_PROJECT_PRODUCTION_URL` ثم `https://sahbi-tn.vercel.app` |

> `sahbi.tn/*` يخدمه static landing worker و`/api/*` فيه يرجع 404، لذلك webhook
> يتسجّل على `https://sahbi-tn.vercel.app/api/telegram/webhook` (أو base URL صريح).

## 4. تسجيل الـwebhook (مرة وحدة)

```bash
curl -X POST https://sahbi-tn.vercel.app/api/telegram/setup \
  -H "Authorization: Bearer $SAHBI_MCP_SECRET"
```

`GET` على نفس الـURL يرجع حالة الـwebhook (`getWebhookInfo`).

## 5. كيف يخدم

- `/start` → يطلب مشاركة الرقم بزر Telegram verified (`request_contact`).
- مشاركة الرقم → `getOrCreateByPhone(phone)` تربط chat بـSahbi user وتقبل التذكيرات.
- **ربط سريع بكود من واتساب (بلا مشاركة الرقم):**
  - المستخدم يكتب في واتساب: «اربط تيليغرام» أو `/link` أو `/telegram`.
  - Sahbi يولّد كود من 8 حروف صالح 15 دقيقة ولمرة وحدة (`telegram_link_codes`) ويعطيه
    رابط مباشر `https://t.me/<bot>?start=link_<CODE>` + الأمر `/start link_<CODE>`.
  - في Telegram: ضغط الرابط أو `/start link_<CODE>` أو `/link <CODE>` يستهلك الكود
    ويربط نفس `user_id` (نفس المحادثة والذاكرة) بلا نسخ الهاتف في `telegram_links`.
  - كود منتهي/مستعمل/غالط → رسالة واضحة تطلب كود جديد من واتساب.
- أي نص من chat مربوط → `runTelegramBrain` (نفس brain: tools، memory، commitments، recurring).
- أوامر deterministic بلا AI: `/help` (دليل الاستعمال)، `/reminders` أو `/tasks` (قائمة
  التذكيرات القادمة والروتينات من نفس المخزن مع توقيت تونس)، `/start` (ترحيب).
- `/stop` أو `/unlink` → يفصل الربط وينضّف المعرّفات.

## المجانية والنقاط

- محادثة Telegram والردود والتذكيرات **ما تخصمش من رصيد النقاط** (`credits`) وما
  تمرّش على `whatsapp/outbound-guard`؛ `runTelegramBrain` ما فيه حتى `charge`.
- رصيد النقاط يبقى يخصّ القنوات المفوترة (مثل ردود واتساب) ويظهر في
  `sahbi_get_user_context`، لذلك البرومبت يوضّح للموديل إنو ما يربطش استمرار
  محادثة Telegram بالنقاط ولا يقول «كل محادثة تستهلك من الرصيد».
- حتى إذا الرصيد 0، Telegram يبقى يجاوب ويسجّل تذكيرات. الميزات المحجوبة على
  الباقة (Pro / Studio Pro) تبقى محجوبة على Telegram كيما في القنوات الأخرى.
- التذكيرات: اللي تتخلق من Telegram (أو آخر محادثة للمستخدم على Telegram) تمشي لـTelegram
  حتى داخل نافذة 24 ساعة. الباقي: داخل النافذة عبر واتساب (Service مجاني)، خارجها عبر
  Telegram إذا الحساب مربوط؛ إذا لا، Utility template مرة وحدة (dedupe) أو ما تتبعتش.
- القناة تتحفظ في `scheduled_jobs.payload.channel` وتمشي مع التكرار (`recurring_tasks`).

## 6. مراقبة كوتا واتساب

- `GET /api/jobs/run` يحسب استهلاك Service للشهر الحالي من `whatsapp_message_statuses.raw.pricing`
  ويسجّل `warn` عند `WHATSAPP_SERVICE_QUOTA_ALERT` (افتراضي 900) و`error` عند 1000.
- `GET /api/admin/whatsapp-usage` (Bearer `SAHBI_MCP_SECRET`) يرجع JSON بالتفصيل.
