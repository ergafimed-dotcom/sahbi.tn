-- 0025_initiatives_and_style_config.sql
--
--  * conversation_initiatives: per-conversation bookkeeping for the proactive
--    sweep (20-hour window from the user's last message, 90 min of quiet,
--    3 initiatives a day max, 3 hours between two initiatives).
--  * messages(role, created_at): the sweep scans recent user messages.
--  * bot_config: the polite Arabic-script invite, the initiative templates
--    and their weights.
--
-- Same security model as 0001: RLS on, no policies, service role only.
-- Idempotent: review, then run in the Supabase SQL editor.

create table if not exists public.conversation_initiatives (
  user_id uuid primary key references public.users (id) on delete cascade,
  last_sent_at timestamptz,
  last_template text,
  sent_today int not null default 0 check (sent_today >= 0),
  day date not null default ((now() at time zone 'Africa/Tunis')::date),
  updated_at timestamptz not null default now()
);

alter table public.conversation_initiatives enable row level security;

comment on table public.conversation_initiatives is
  'Per-conversation initiative counters (daily cap, last template). RLS enabled with no policies: service role only.';

create index if not exists messages_role_created_at_idx
  on public.messages (role, created_at desc);

insert into public.bot_config (key, value, category, label) values
  (
    'copy.arabic_invite',
    to_jsonb($copy$بالمناسبة، كان ترتاح أكثر بالحروف العربية أنا نفهم الدارجة بالعربية مليح ونحب العربية برشا 😊$copy$::text),
    'copy',
    'Invitation polie à écrire en arabe'
  ),
  (
    'initiative.absence',
    jsonb_build_array(
      $t$يا {name}، راك خليت بلاصة في الحديث 😉.$t$::text,
      $t$يا {name}، حسّيتك تلهيت شوية... أيا كيف ترجع قلي شنوة جديدك.$t$::text,
      $t$يا {name}، وينك أي؟ 😄 إذا تحب نعاونك في حاجة، أنا هنا.$t$::text,
      $t$يا {name}، وين غطست؟ 😄 كي ترجع، قلّي شنوة الجديد ولا خلّيني نذكّرك بحاجة.$t$::text
    ),
    'initiative',
    'Relances quand la conversation est calme'
  ),
  (
    'initiative.topic',
    jsonb_build_array(
      $t$يا {name}،مازال في بالي آخر كلام حكيناه على : {topic}.نكملوا فيه ولا نقلبو الصفحة؟$t$::text,
      $t$يا {name}، رجعت تفكرت «{topic}».كان تحب نزيدو نفصّلوه راني حاضر.$t$::text
    ),
    'initiative',
    'Relances sur le dernier sujet'
  ),
  (
    'initiative.task',
    jsonb_build_array(
      $t$يا {name}، {task} قاعدة معلّقة. تحب نذكّرك بيها ولا نأجلوها؟$t$::text,
      $t$يا {name}، فكرة صغيرة: {task} نكمّلوها اليوم ولا نرجعولها مبعد؟$t$::text
    ),
    'initiative',
    'Relances sur une tâche ouverte'
  ),
  ('weights.initiative_window_hours', to_jsonb(20), 'weights', 'Fenêtre des initiatives (heures)'),
  ('weights.initiative_quiet_minutes', to_jsonb(90), 'weights', 'Silence minimum avant une initiative (minutes)'),
  ('weights.initiative_daily_max', to_jsonb(3), 'weights', 'Initiatives par jour au maximum'),
  ('weights.initiative_min_gap_hours', to_jsonb(3), 'weights', 'Écart minimum entre deux initiatives (heures)')
on conflict (key) do nothing;
