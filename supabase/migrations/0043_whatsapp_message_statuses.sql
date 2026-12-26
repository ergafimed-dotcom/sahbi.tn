-- 0043_whatsapp_message_statuses.sql
--
-- Meta delivery status callbacks (sent / delivered / read / failed / deleted)
-- for outbound WhatsApp messages, keyed by the Meta message id (wamid).
--
--  * Every outbound reminder records its wamid in `messages.wa_message_id`
--    (joined with `scheduled_jobs.payload->>'wa_message_id'`), so these rows
--    prove whether WhatsApp actually delivered it or why it failed.
--  * One row per (wa_message_id, status): Meta may retry a callback, the
--    upsert keeps the latest occurred_at and error details.
--  * Same security model as 0001: RLS enabled with no policies, service role
--    only. Idempotent: safe to re-run.

create table if not exists public.whatsapp_message_statuses (
  id uuid primary key default gen_random_uuid(),
  wa_message_id text not null,
  status text not null
    check (status in ('sent', 'delivered', 'read', 'failed', 'deleted')),
  recipient_phone text,
  error_code int,
  error_title text,
  error_message text,
  occurred_at timestamptz not null default now(),
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (wa_message_id, status)
);

create index if not exists whatsapp_message_statuses_wa_message_id_idx
  on public.whatsapp_message_statuses (wa_message_id);

create index if not exists whatsapp_message_statuses_occurred_at_idx
  on public.whatsapp_message_statuses (occurred_at desc);

alter table public.whatsapp_message_statuses enable row level security;

comment on table public.whatsapp_message_statuses is
  'Meta WhatsApp delivery status callbacks (sent/delivered/read/failed/deleted) per wamid. RLS enabled with no policies: service role only.';
