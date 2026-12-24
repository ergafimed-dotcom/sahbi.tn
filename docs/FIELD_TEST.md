> **CONFIDENTIEL | Usage interne uniquement.** Ne pas publier.

# الاختبار الميداني الحي — واتساب + العقل + جسر MCP

الغرض: التحقق من مسار واحد كامل: رسالة واتساب حقيقية → `/api/whatsapp/webhook` → العقل والأدوات الداخلية → Supabase → الرد على واتساب، مع مراقبة الكريديت والذاكرة والإحالات. (جسر MCP للوكلاء الخارجيين يُختبر منفصلاً في القسم 1.)

## 0. الشروط الحالية

| العنصر | الحالة |
| --- | --- |
| تطبيق Next.js | يعمل على `http://localhost:3000` (و `http://192.168.1.132:3000`) |
| `SAHBI_MCP_SECRET` | مضبوط في `.env.local` |
| Supabase | الهجرات `0001`–`0008` مطبّقة على `<project-ref>` |
| `/api/mcp` | يعمل: `initialize` و`tools/list` (21 أداة) و`tools/call` |
| قناة واتساب العامة | Meta Cloud API → `/api/whatsapp/webhook` (لا تحتاج OpenBot) |
| تسجيل MCP في وكيل OpenBot (اختياري) | خطوة يدوية على المالك |

## 1. تهيئة جسر MCP لوكيل OpenBot (اختياري)

1. افتح OpenBot → الوكيل المطلوب → إعدادات الوكيل.
2. MCP/Tools → أضف خادم **HTTP**:
   - URL محلياً: `http://localhost:3000/api/mcp` — أو الإنتاج: `https://sahbi-tn.vercel.app/api/mcp`
   - Header: `Authorization: Bearer <SAHBI_MCP_SECRET>` (القيمة في `.env.local`)
3. أضف تعليمات النظام (انظر `docs/OPENBOT_BRIDGE.md`).
4. تأكد أن الأدوات الـ21 ظاهرة للوكيل.

## 2. الحالات الثلاث

### الحالة 1 — الربط الفعلي (+35)
1. من رقم واتساب **غير مربوط**، أرسل إلى رقم صاحبي:
   `Ahla ya Sahbi ! invite: SAHBI-XXXXXX`
   (أو كود CONNECT إن كان لديك حساب على الموقع).
2. المتوقع:
   - المسار الحتمي (`link_whatsapp_to_account`) أو أداة `sahbi_link_account` يربط الرقم.
   - الرد يذكر أن الحساب ارتبط.
   - في `/compte`: يظهر رقم واتساب في «WhatsApp lié» ومعه **+35** مرة واحدة.
   - في `account_linked_identities`: صف `provider = whatsapp`.
3. أعد إرسال نفس الرسالة: لا تُضاف +35 مرة ثانية.

### الحالة 2 — الذاكرة والاستهلاك
1. أرسل: `ذكرني نعيط لسامي غدوة الصباح` أو `خبّي تفضيل: نحب نجاوبك بالدارجة`.
2. المتوقع:
   - إنشاء commitment/reminder أو preference في Supabase.
   - `messages` يحفظ رسالة المستخدم ورد المساعد.
   - `credit_entries` يسجل خصم usage، والرصيد ينقص مرة واحدة فقط.
3. أرسل نفس الطلب مرة أخرى بنفس message id إن أمكن: لا خصم مزدوج.

### الحالة 3 — الإحالة المؤهلة (+75)
1. أنشئ جلسة جديدة بكود إحالة حساب المضيف (`SAHBI-XXXXXX`) من الموقع أو من رسالة `invite:`.
2. المتوقع قبل التوثيق:
   - `referral_rewards.status = pending`
   - رصيد المضيف **لم يتغير**.
3. من رقم المدعو، أرسل رسالة إلى صاحبي ليُربط رقمه.
4. المتوقع بعد التوثيق:
   - الحالة تتحول إلى `qualified`.
   - رصيد المضيف **+75** مرة واحدة.
   - `/compte` يعرض «+75 validés» بدل «+75 en attente».
5. كرر التوثيق: لا تُضاف +75 مرة ثانية.

## 3. المراقبة بدون كشف الأسرار

في Supabase SQL Editor (استعلامات قراءة فقط، لا تُظهر الأكواد الكاملة):

```sql
-- حالة الإحالات
select status, count(*) from public.referral_rewards group by status;

-- الهويات المرتبطة (آخر 4 محارف فقط)
select provider, right(identifier, 4) as last4, verified_at
from public.account_linked_identities
order by created_at desc limit 20;

-- آخر حركات الكريديت
select kind, label, amount, created_at
from public.credit_entries
order by created_at desc limit 20;

-- رسائل اختبارية حديثة
select role, model, created_at
from public.messages
order by created_at desc limit 20;
```

## 4. تنظيف بيانات الاختبار

> لا تنفّذ الحذف إلا بعد مراجعة نتائج `select`. استبدل الأرقام والأكواد التجريبية فقط.

```sql
begin;

-- راجع أولاً:
select id, phone from public.users where phone = '+216…<test>';
select id, wa_message_id from public.messages
where user_id in (select id from public.users where phone = '+216…<test>');

-- الحذف:
delete from public.inbound_events where phone = '+216…<test>';
delete from public.messages
where user_id in (select id from public.users where phone = '+216…<test>');
delete from public.account_identities where phone = '+216…<test>';
delete from public.users where phone = '+216…<test>';

-- إن أنشأت حساباً تجريبياً كاملاً، احذفه بالمعرّف (cascade ينظف الباقي):
-- delete from public.accounts where id = '<ACCOUNT_UUID>'::uuid;

rollback; -- بعد المراجعة استبدلها بـ commit
```

بديل آلي: `npm run test:e2e:bridge -- --yes` ينشئ حساباته الاختبارية ويحذفها بنفسه.

## 5. معايير القبول

- [ ] رسالة واتساب حقيقية وصلت وعولجت فردّ العقل.
- [ ] رقم واتساب مرتبط وظهر في `/compte`.
- [ ] +35 مرة واحدة فقط.
- [ ] خصم usage مرة واحدة، بدون تكرار.
- [ ] إحالة pending ثم qualified ثم +75 مرة واحدة.
- [ ] لا أخطاء في السجلات (`/api/mcp` 200، لا 401/500).

## 6. استكشاف الأخطاء

| العرض | السبب المحتمل |
| --- | --- |
| OpenBot لا يرى الأدوات | MCP غير مضاف أو URL خاطئ أو الوكيل يحتاج إعادة تحميل |
| `401 Unauthorized` | ترويسة Bearer خاطئة أو `SAHBI_MCP_SECRET` غير مطابق |
| `account_identities indisponible` | الهجرة 0006 غير مطبقة |
| لا تُضاف +35 | الهوية ليست whatsapp أو الرقم مربوط بحساب آخر |
| +75 تبقى `pending` | لم يتم توثيق واتساب المدعو بعد |
| `429` من الموقع | rate limit (10–20 طلباً في الدقيقة لكل IP) |

