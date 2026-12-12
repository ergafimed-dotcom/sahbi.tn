# إعدادات لغة وكيل OpenBot | الدارجة التونسية advanced

هذا المجلد هو المصدر المعتمد (source of truth) لإعدادات لغة وكيل
`Sahbi de FX` في OpenBot، بمستوى دارجة تونسية `advanced`.

## المحتوى

| الملف | الدور |
|---|---|
| `config/agent-language.json` | ضبط اللهجة: `dialectLevel: advanced`، القواعد النحوية التونسية، التبديل الفرنسي، مطابقة النبرة، وقواعد الصدق |
| `prompts/sahbi-system-prompt.md` | نص التعليمات الكامل القابل للصق في الوكيل: هوية، دارجة advanced، نبرة، صدق، أسلوب واتساب، وحدود أمنية |
| `skills/tunisian-derja-arabic/SKILL.md` | مهارة محلية مختصرة للردود اليومية بالدارجة التونسية والعربية |

## أين طُبّق فعلياً

1. **الوكيل الحي في OpenBot** (الوكيل `Sahbi de FX`، معرفه
   `agent-e4415457-2bf3-4203-91a7-498e7714f3cd`): حُدّث قسم الأسلوب في
   ملف `AGENTS.md` داخل مجلد عمله بنفس قواعد `advanced`، مع إبقاء قسم
   الحدود الأمنية وقسم المهام والحساب كما هما دون أي مساس.
2. **مهارات الوكيل الحي**: نُسخت مهارة `lahja` المنزلة من `skills.sh`
   إلى مجلد مهارات الوكيل (`.agents/skills/lahja` ومرآتها
   `.claude/skills/lahja`)، وأُضيفت مهارة `tunisian-derja-arabic`
   بالصيغة نفسها، وسُجلت المهارة الجديدة في `skills-lock.json` بنفس
   تنسيق التجزئة المستعمل في المشروع، مع نسخة حزمة في مكتبة المهارات
   المحلية.
3. **تطبيق ويب Sahbi** (هذا المشروع): حُدّث نص
   نظام الدعم في `src/app/api/support/route.ts` إلى نفس مستوى
   `advanced` مع إبقاء الحقائق الثابتة عن الكريدات وكود الجلسة، وأُضيفت
   توجيهات اللغة إلى رسالة التوجيه للوكيل في
   `src/whatsapp/webhook.ts`، وأُضيف سطر المستوى إلى `AGENTS.md` في
   جذر المشروع.

## مهارات منزلة من skills.sh

بحثاً عن مهارة جاهزة للعربية والدارجة، فُحصت المرشحات التالية في
https://www.skills.sh بتاريخ العمل على هذا الإعداد، وكلها بتقييمات
أمنية `PASS` من Gen وSocket وSnyk:

| المهارة | المصدر | القرار |
|---|---|---|
| `lahja` | `majdghithan/agent-skills` | نُزّلت وثُبتت: منهجية نحوية للهجات مع عمود تونسي موثق في الدليل المغاربي |
| `arabic-copywriting-dialects` | `arabagentskills/skills` | نُزّلت وثُبتت في مهارات OpenCode كمرجع توجيه بين اللهجات وكتابة واتساب |
| `darijadz` | `musautomation/darijadz-skill` | استُبعدت عن البوت: جزائرية صراحة وتنص على أنها ليست تونسية |
| `arabic-darija-translator` | `vantaflow/claude-skills-collection` | استُبعدت عن البوت: مبنية على الترميز المغربي |

لا توجد في `skills.sh`، وقت البحث، مهارة مخصصة للدارجة التونسية
المحادثة، لذلك بُنيت مهارة `tunisian-derja-arabic` المحلية فوق قواعد
`lahja` التونسية الموثقة، بدل اختراع صيغ غير موثقة.

أوامر إعادة التنزيل عند الحاجة:

```powershell
cd C:\Users\herga\.config\opencode\skills
npx --yes skills add https://github.com/majdghithan/agent-skills --skill lahja
npx --yes skills add https://github.com/arabagentskills/skills --skill arabic-copywriting-dialects
```

## إعادة التطبيق يدوياً

إذا أُعيد تثبيت OpenBot أو تغير مجلد عمل الوكيل:

1. الصق محتوى `prompts/sahbi-system-prompt.md` في تعليمات الوكيل، أو
   حدّث قسم الأسلوب في `AGENTS.md` الخاص به بقواعد الملف نفسه.
2. انسخ مجلد `skills/tunisian-derja-arabic` إلى
   `.agents/skills/` داخل مجلد عمل الوكيل وإلى مرآته `.claude/skills/`.
3. تأكد أن `dialectLevel` في `config/agent-language.json` يساوي
   `advanced`، وهو الضبط المعتمد في كل نسخة من هذه الملفات.
