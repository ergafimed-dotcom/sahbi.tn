-- Sahbi (sahbi.tn) initial schema.
--
-- Security model: the application only talks to Postgres through the Supabase
-- service-role key from the server. Row Level Security is enabled on every
-- table and NO policies are created, so anon/authenticated keys can neither
-- read nor write. The service role bypasses RLS by design.

create extension if not exists pgcrypto;

-- One row per WhatsApp user, keyed by E.164 phone number.
create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  phone text unique not null,
  plan text not null default 'free' check (plan in ('free', 'pro')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Conversation log: idempotency (wa_message_id) and LLM context window.
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  wa_message_id text unique,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  model text,
  created_at timestamptz not null default now()
);

-- Recent-history reads filter by user and sort by creation time.
create index if not exists messages_user_id_created_at_idx
  on public.messages (user_id, created_at desc);

-- Daily quota counters, one row per user per Africa/Tunis calendar day.
create table if not exists public.daily_usage (
  user_id uuid not null references public.users (id) on delete cascade,
  usage_date date not null,
  message_count int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, usage_date)
);

-- Atomically reserves one message from the daily quota.
-- Returns the new count, or NULL when the limit is already reached.
create or replace function public.increment_daily_usage(
  p_user_id uuid,
  p_usage_date date,
  p_limit int
)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count int;
begin
  if p_limit <= 0 then
    return null;
  end if;

  insert into public.daily_usage (user_id, usage_date, message_count, updated_at)
  values (p_user_id, p_usage_date, 1, now())
  on conflict (user_id, usage_date) do update
    set message_count = public.daily_usage.message_count + 1,
        updated_at = now()
    where public.daily_usage.message_count < p_limit
  returning message_count into v_count;

  return v_count;
end;
$$;

-- SECURITY DEFINER runs with the owner's privileges, and PostgREST exposes
-- public functions as RPC: make sure API roles cannot call it directly.
revoke all on function public.increment_daily_usage(uuid, date, int) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon')
     and exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.increment_daily_usage(uuid, date, int) from anon, authenticated';
  end if;
  -- The server-side Supabase client uses the service role: it MUST be able to
  -- call the RPC now that EXECUTE was revoked from PUBLIC.
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.increment_daily_usage(uuid, date, int) to service_role';
  end if;
end;
$$;

-- Service-role only: RLS enabled and zero policies on every table.
alter table public.users enable row level security;
alter table public.messages enable row level security;
alter table public.daily_usage enable row level security;

comment on table public.users is 'WhatsApp users. RLS enabled with no policies: service role only.';
comment on table public.messages is 'Conversation messages. RLS enabled with no policies: service role only.';
comment on table public.daily_usage is 'Daily quota counters. RLS enabled with no policies: service role only.';
