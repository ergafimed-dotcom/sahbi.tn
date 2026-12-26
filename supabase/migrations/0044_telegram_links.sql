-- 0044_telegram_links.sql
--
-- Telegram <-> Sahbi account links for the free secondary channel.
--
--  * One row per Telegram chat. `chat_id` is the Telegram chat id as a string.
--  * The phone number only comes from Telegram's `request_contact` button
--    (verified server-side against the sender's user id), normalized to E.164,
--    then resolved to a Sahbi `users` row through the same account service the
--    WhatsApp webhook uses.
--  * `user_id` is nulled (not cascaded) if the Sahbi account is deleted, so the
--    link stops silently instead of pointing at a dangling user.
--  * Same security model as 0001: RLS enabled, no policies, service role only.
--  * Idempotent: safe to re-run.

create table if not exists public.telegram_links (
  id uuid primary key default gen_random_uuid(),
  chat_id text not null unique,
  telegram_user_id text,
  username text,
  phone text,
  user_id uuid references public.users (id) on delete set null,
  linked_at timestamptz,
  disabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists telegram_links_user_id_idx
  on public.telegram_links (user_id);

create index if not exists telegram_links_phone_idx
  on public.telegram_links (phone);

create index if not exists telegram_links_telegram_user_id_idx
  on public.telegram_links (telegram_user_id);

alter table public.telegram_links enable row level security;

comment on table public.telegram_links is
  'Telegram chats linked to Sahbi accounts (free channel). RLS enabled with no policies: service role only.';
