-- 0026_initiative_controls.sql
--
-- Controls for the proactive initiative engine:
--  * conversation_initiatives.paused: stop initiatives for one conversation
--    without deleting its counters.
--  * bot_config 'initiative.enabled': global on/off switch.
--  * an index for the admin dashboard (latest initiatives first).
--
-- Same security model as 0001: RLS on, no policies, service role only.
-- Idempotent: review, then run in the Supabase SQL editor.

alter table public.conversation_initiatives
  add column if not exists paused boolean not null default false;

create index if not exists conversation_initiatives_last_sent_at_idx
  on public.conversation_initiatives (last_sent_at desc nulls last);

insert into public.bot_config (key, value, category, label) values
  (
    'initiative.enabled',
    to_jsonb(true),
    'initiative',
    'Activer les initiatives proactives'
  )
on conflict (key) do nothing;
