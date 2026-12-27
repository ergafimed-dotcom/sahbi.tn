-- 0045_telegram_link_codes.sql
--
-- One-time codes that move an existing Sahbi account to Telegram without
-- sharing or copying the phone number there.
--
--  * Issued from an already-authenticated channel (WhatsApp / site).
--  * Short-lived (15 minutes) and single-use: `used_at` is set atomically.
--  * Consumed by the Telegram bot through a t.me deep link (`/start link_CODE`)
--    or `/link CODE`, which creates a `telegram_links` row keyed by `user_id`
--    with `phone = null` (the phone stays in `users` only).
--  * Same security model as 0044: RLS enabled, no policies, service role only.
--  * Idempotent: safe to re-run.

create table if not exists public.telegram_link_codes (
  code text primary key,
  user_id uuid not null references public.users (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists telegram_link_codes_user_id_idx
  on public.telegram_link_codes (user_id);

create index if not exists telegram_link_codes_expires_at_idx
  on public.telegram_link_codes (expires_at);

alter table public.telegram_link_codes enable row level security;

comment on table public.telegram_link_codes is
  'One-time Sahbi account -> Telegram linking codes (15 min). RLS enabled with no policies: service role only.';
