# Telegram bot Sahbi (canal مجاني)

قناة ثانية مجانية: نفس `Sahbi` يجاوب ويذكّر على Telegram بلا أي فاتورة Meta.
الزر في الموقع يفتح `https://t.me/<bot>?start=sahbi`.

## 1. إنشاء البوت

1. في Telegram افتح [@BotFather](https://t.me/BotFather) وأرسل `/newbot`.
2. اختار اسم (مثلا `Sahbi Assistant`) ثم username ينتهي بـ`bot` (مثلا `SahbiTnBot`).
3. خذ **token** اللي يعطيك BotFather.
4. اختيار username عشوائي طويل للـ`TELEGRAM_WEBHOOK_SECRET` (مثلا `openssl rand -hex 32`).

## 2. Supabase

طبّق migration `supabase/migrations/0044_telegram_links.sql` (SQL Editor) — تصنع جدول
`telegram_links` (chat_id ↔ user_id/phone) مع RLS.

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
- أي نص من chat مربوط → `runTelegramBrain` (نفس brain: tools، memory، commitments، recurring).
- `/stop` أو `/unlink` → يفصل الربط.
- التذكيرات خارج نافذة 24 ساعة (Service) تروح لـTelegram المجاني إذا الحساب مربوط؛
  إذا لا، Utility template مرة وحدة (dedupe) أو ما تتبعتش.

## 6. مراقبة كوتا واتساب

- `GET /api/jobs/run` يحسب استهلاك Service للشهر الحالي من `whatsapp_message_statuses.raw.pricing`
  ويسجّل `warn` عند `WHATSAPP_SERVICE_QUOTA_ALERT` (افتراضي 900) و`error` عند 1000.
- `GET /api/admin/whatsapp-usage` (Bearer `SAHBI_MCP_SECRET`) يرجع JSON بالتفصيل.
