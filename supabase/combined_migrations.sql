-- Sahbi combined migrations (generated 2026-12-12): all numbered files in order.

-- ===== 0001_init.sql =====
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


-- ===== 0002_memory_scheduler.sql =====
-- Sahbi (sahbi.tn) memory + scheduler schema.
--
-- Adds the trace id to the existing conversation log and the tables owned by
-- the memory layer (people graph, commitments, preferences, approvals) and by
-- the scheduler (durable jobs).
--
-- Security model (same as 0001): the application only talks to Postgres
-- through the Supabase service-role key from the server. RLS is enabled on
-- every new table and NO policies are created, so anon/authenticated keys can
-- neither read nor write. The service role bypasses RLS by design.
--
-- This migration is idempotent: every statement is safe to re-run.

-- Trace propagation: one id follows intake -> queue -> memory -> scheduler.
alter table public.messages add column if not exists trace_id text;

comment on column public.messages.trace_id is
  'Trace id propagated from the inbound event through agent, memory and scheduler.';

-- People graph: one row per person the user mentions (client, colleague, family...).
create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  display_name text not null,
  role text,
  preferences text[] not null default '{}',
  notes text[] not null default '{}',
  last_interaction_at timestamptz,
  open_items text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists people_user_id_idx on public.people (user_id);

-- Commitments / open loops: something the user owes, waits on, or wants a reminder for.
create table if not exists public.commitments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  title text not null,
  person_ref uuid references public.people (id) on delete set null,
  direction text not null
    check (direction in ('i_owe', 'waiting_on_them', 'reminder')),
  due_at timestamptz,
  status text not null default 'open'
    check (status in ('open', 'waiting', 'snoozed', 'completed', 'cancelled')),
  source_context text not null,
  snoozed_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Digest and overdue scans filter by user + active status and sort by due date.
create index if not exists commitments_user_id_status_due_at_idx
  on public.commitments (user_id, status, due_at);

create index if not exists commitments_person_ref_idx on public.commitments (person_ref);

-- User preferences: free-form key/value rules (quiet_hours, tone, language...).
create table if not exists public.preferences (
  user_id uuid not null references public.users (id) on delete cascade,
  key text not null,
  value text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- Human-in-the-loop approvals for external, financial or social actions.
create table if not exists public.action_approvals (
  approval_id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  action_type text not null
    check (action_type in ('send_message', 'schedule_event', 'make_payment', 'external_api', 'social_post')),
  preview_summary text not null,
  expires_at timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'expired')),
  action_payload jsonb,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

-- findPending filters by user + status; expire() scans pending rows by expiry.
create index if not exists action_approvals_user_id_status_idx
  on public.action_approvals (user_id, status);
create index if not exists action_approvals_status_expires_at_idx
  on public.action_approvals (status, expires_at);

-- Durable scheduler jobs: digests, reminders, overdue follow-ups.
create table if not exists public.scheduled_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  kind text not null
    check (kind in ('morning_digest', 'commitment_reminder', 'overdue_follow_up')),
  run_at timestamptz not null,
  idempotency_key text not null unique,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'running', 'done', 'failed', 'cancelled')),
  attempts int not null default 0,
  last_error text,
  last_trace_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The worker claims due jobs: where status = 'pending' and run_at <= now().
create index if not exists scheduled_jobs_status_run_at_idx
  on public.scheduled_jobs (status, run_at);
create index if not exists scheduled_jobs_user_id_idx on public.scheduled_jobs (user_id);

-- Service-role only: RLS enabled and zero policies on every new table.
alter table public.people enable row level security;
alter table public.commitments enable row level security;
alter table public.preferences enable row level security;
alter table public.action_approvals enable row level security;
alter table public.scheduled_jobs enable row level security;

comment on table public.people is
  'People graph per user. RLS enabled with no policies: service role only.';
comment on table public.commitments is
  'Commitments / open loops per user. RLS enabled with no policies: service role only.';
comment on table public.preferences is
  'Per-user preferences (quiet_hours, tone...). RLS enabled with no policies: service role only.';
comment on table public.action_approvals is
  'Human-in-the-loop action approvals. RLS enabled with no policies: service role only.';
comment on table public.scheduled_jobs is
  'Durable scheduler jobs. RLS enabled with no policies: service role only.';


-- ===== 0003_accounts_credits.sql =====
-- Sahbi accounts, session codes and credits.
--
-- Same security model as 0001: every table has RLS enabled with no policies,
-- the server talks through the service-role key only, and the RPCs are
-- executable by service_role only.

create extension if not exists pgcrypto;

-- One row per person (or team) that owns a credit balance.
create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(),
  referral_code text unique not null
    default ('SAHBI-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6))),
  referred_by uuid references public.accounts (id) on delete set null,
  credits int not null default 200 check (credits >= 0),
  tokens_used bigint not null default 0 check (tokens_used >= 0),
  messages int not null default 0 check (messages >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Session codes that open an account. A person can link several codes to the
-- same balance (each linked code grants +35 credits).
create table if not exists public.account_codes (
  code text primary key,
  account_id uuid not null references public.accounts (id) on delete cascade,
  is_primary boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists account_codes_account_id_idx
  on public.account_codes (account_id);

-- Append-only credit ledger (welcome, add-account, referral, usage).
create table if not exists public.credit_entries (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  kind text not null check (kind in ('welcome', 'add-account', 'referral', 'usage')),
  label text not null,
  amount int not null,
  created_at timestamptz not null default now()
);

create index if not exists credit_entries_account_id_created_at_idx
  on public.credit_entries (account_id, created_at desc);

-- Normalises "CONNECT:ABC" / " abc " to "CONNECT:abc".
create or replace function public.sahbi_normalize_code(p_code text)
returns text
language sql
immutable
as $$
  select case
    when p_code is null or btrim(p_code) = '' then null
    else 'CONNECT:' || lower(
      case when btrim(p_code) ~* '^CONNECT:' then substr(btrim(p_code), 9) else btrim(p_code) end
    )
  end;
$$;

-- Full account summary consumed by the website (matches AccountSummary).
create or replace function public.account_summary(p_code text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'account', jsonb_build_object(
      'id', a.id,
      'codes', (
        select coalesce(jsonb_agg(c.code order by c.is_primary desc, c.created_at), '[]'::jsonb)
        from public.account_codes c where c.account_id = a.id
      ),
      'referralCode', a.referral_code,
      'referredBy', a.referred_by,
      'credits', a.credits,
      'tokensUsed', a.tokens_used,
      'messages', a.messages,
      'history', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', e.id, 'kind', e.kind, 'label', e.label, 'amount', e.amount, 'at', e.created_at
        ) order by e.created_at desc), '[]'::jsonb)
        from (
          select * from public.credit_entries
          where account_id = a.id
          order by created_at desc
          limit 50
        ) e
      ),
      'createdAt', a.created_at
    )
  )
  from public.accounts a
  join public.account_codes c on c.account_id = a.id
  where c.code = public.sahbi_normalize_code(p_code);
$$;

-- Opens an existing session code, or creates the account on first use.
-- A valid referral code credits the inviter with +75.
create or replace function public.open_account_session(p_code text, p_referral text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account public.accounts%rowtype;
  v_inviter uuid;
  v_summary jsonb;
begin
  if v_code is null or length(v_code) < 12 then
    raise exception 'Code de session invalide.';
  end if;

  select a.* into v_account
  from public.accounts a
  join public.account_codes c on c.account_id = a.id
  where c.code = v_code;

  if found then
    return public.account_summary(v_code);
  end if;

  insert into public.accounts default values returning * into v_account;
  insert into public.account_codes (code, account_id, is_primary)
    values (v_code, v_account.id, true);
  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account.id, 'welcome', 'Bienvenue: 200 crédits offerts', 200);

  if p_referral is not null and btrim(p_referral) <> '' then
    select a.id into v_inviter
    from public.accounts a
    where a.referral_code = upper(btrim(p_referral))
    limit 1;

    if v_inviter is not null and v_inviter <> v_account.id then
      update public.accounts
        set credits = credits + 75, updated_at = now()
        where id = v_inviter;
      insert into public.credit_entries (account_id, kind, label, amount)
        values (v_inviter, 'referral', 'Ami invité: +75 crédits', 75);
      update public.accounts set referred_by = v_inviter where id = v_account.id;
    end if;
  end if;

  v_summary := public.account_summary(v_code);
  return v_summary;
end;
$$;

-- Links a new session code to the same account and grants +35 credits.
create or replace function public.add_account_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account_id uuid;
  v_count int;
  v_new_code text;
begin
  select account_id into v_account_id from public.account_codes where code = v_code;
  if v_account_id is null then raise exception 'Code de session inconnu.'; end if;

  select count(*) into v_count from public.account_codes where account_id = v_account_id;
  if v_count >= 10 then raise exception 'Maximum 10 comptes liés.'; end if;

  v_new_code := 'CONNECT:' || replace(gen_random_uuid()::text, '-', '');
  insert into public.account_codes (code, account_id) values (v_new_code, v_account_id);
  update public.accounts
    set credits = credits + 35, updated_at = now()
    where id = v_account_id;
  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account_id, 'add-account', 'Compte ajouté: +35 crédits', 35);

  return public.account_summary(v_code);
end;
$$;

create or replace function public.get_account_referral(p_code text)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select a.referral_code
  from public.accounts a
  join public.account_codes c on c.account_id = a.id
  where c.code = public.sahbi_normalize_code(p_code);
$$;

-- Charges the account for real token usage: 1 credit per started 1 000 tokens.
create or replace function public.record_token_usage(
  p_code text,
  p_tokens int,
  p_label text default 'Échange Sahbi'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account_id uuid;
  v_credits int;
  v_cost int := greatest(1, ceil(greatest(p_tokens, 1) / 1000.0)::int);
begin
  select account_id into v_account_id from public.account_codes where code = v_code;
  if v_account_id is null then raise exception 'Code de session inconnu.'; end if;

  select credits into v_credits from public.accounts where id = v_account_id for update;
  if v_credits < v_cost then
    raise exception 'Pas assez de crédits: % requis, % disponibles.', v_cost, v_credits;
  end if;

  update public.accounts
    set credits = credits - v_cost,
        tokens_used = tokens_used + greatest(p_tokens, 1),
        messages = messages + 1,
        updated_at = now()
    where id = v_account_id;
  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account_id, 'usage', p_label || ': ' || greatest(p_tokens, 1) || ' tokens', -v_cost);

  return public.account_summary(v_code);
end;
$$;

-- Service-role only.
alter table public.accounts enable row level security;
alter table public.account_codes enable row level security;
alter table public.credit_entries enable row level security;

revoke all on function public.sahbi_normalize_code(text) from public;
revoke all on function public.account_summary(text) from public;
revoke all on function public.open_account_session(text, text) from public;
revoke all on function public.add_account_code(text) from public;
revoke all on function public.get_account_referral(text) from public;
revoke all on function public.record_token_usage(text, int, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.account_summary(text) to service_role;
    grant execute on function public.open_account_session(text, text) to service_role;
    grant execute on function public.add_account_code(text) to service_role;
    grant execute on function public.get_account_referral(text) to service_role;
    grant execute on function public.record_token_usage(text, int, text) to service_role;
  end if;
end;
$$;


-- ===== 0004_short_session_refs.sql =====
-- Short session refs (e.g. IF654C) that map to a full CONNECT code.
--
-- The person sends "ref IF654C" on WhatsApp; the assistant resolves it to the
-- long session code that opens the account in Supabase/OpenBot.

alter table public.account_codes add column if not exists short_code text;

-- Six unambiguous characters (no I, O, 0, 1), unique among existing refs.
create or replace function public.sahbi_new_short_code()
returns text
language plpgsql
volatile
as $$
declare
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  candidate text;
  i int;
begin
  loop
    candidate := '';
    for i in 1..6 loop
      candidate := candidate || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.account_codes where short_code = candidate);
  end loop;
  return candidate;
end;
$$;

do $$
declare
  r record;
begin
  for r in select code from public.account_codes where short_code is null loop
    update public.account_codes
      set short_code = public.sahbi_new_short_code()
      where code = r.code;
  end loop;
end;
$$;

alter table public.account_codes alter column short_code set not null;

create unique index if not exists account_codes_short_code_key
  on public.account_codes (short_code);

-- Summary now exposes { "CONNECT:…": "IF654C" } for every linked code.
create or replace function public.account_summary(p_code text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'account', jsonb_build_object(
      'id', a.id,
      'codes', (
        select coalesce(jsonb_agg(c.code order by c.is_primary desc, c.created_at), '[]'::jsonb)
        from public.account_codes c where c.account_id = a.id
      ),
      'refs', (
        select coalesce(jsonb_object_agg(c.code, c.short_code), '{}'::jsonb)
        from public.account_codes c where c.account_id = a.id
      ),
      'referralCode', a.referral_code,
      'referredBy', a.referred_by,
      'credits', a.credits,
      'tokensUsed', a.tokens_used,
      'messages', a.messages,
      'history', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', e.id, 'kind', e.kind, 'label', e.label, 'amount', e.amount, 'at', e.created_at
        ) order by e.created_at desc), '[]'::jsonb)
        from (
          select * from public.credit_entries
          where account_id = a.id
          order by created_at desc
          limit 50
        ) e
      ),
      'createdAt', a.created_at
    )
  )
  from public.accounts a
  join public.account_codes c on c.account_id = a.id
  where c.code = public.sahbi_normalize_code(p_code);
$$;

-- Session creation assigns a short ref to the first code.
create or replace function public.open_account_session(p_code text, p_referral text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account public.accounts%rowtype;
  v_inviter uuid;
begin
  if v_code is null or length(v_code) < 12 then
    raise exception 'Code de session invalide.';
  end if;

  select a.* into v_account
  from public.accounts a
  join public.account_codes c on c.account_id = a.id
  where c.code = v_code;

  if found then
    return public.account_summary(v_code);
  end if;

  insert into public.accounts default values returning * into v_account;
  insert into public.account_codes (code, account_id, is_primary, short_code)
    values (v_code, v_account.id, true, public.sahbi_new_short_code());
  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account.id, 'welcome', 'Bienvenue: 200 crédits offerts', 200);

  if p_referral is not null and btrim(p_referral) <> '' then
    select a.id into v_inviter
    from public.accounts a
    where a.referral_code = upper(btrim(p_referral))
    limit 1;

    if v_inviter is not null and v_inviter <> v_account.id then
      update public.accounts
        set credits = credits + 75, updated_at = now()
        where id = v_inviter;
      insert into public.credit_entries (account_id, kind, label, amount)
        values (v_inviter, 'referral', 'Ami invité: +75 crédits', 75);
      update public.accounts set referred_by = v_inviter where id = v_account.id;
    end if;
  end if;

  return public.account_summary(v_code);
end;
$$;

-- Linked codes also get their own short ref.
create or replace function public.add_account_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account_id uuid;
  v_count int;
  v_new_code text;
begin
  select account_id into v_account_id from public.account_codes where code = v_code;
  if v_account_id is null then raise exception 'Code de session inconnu.'; end if;

  select count(*) into v_count from public.account_codes where account_id = v_account_id;
  if v_count >= 10 then raise exception 'Maximum 10 comptes liés.'; end if;

  v_new_code := 'CONNECT:' || replace(gen_random_uuid()::text, '-', '');
  insert into public.account_codes (code, account_id, short_code)
    values (v_new_code, v_account_id, public.sahbi_new_short_code());
  update public.accounts
    set credits = credits + 35, updated_at = now()
    where id = v_account_id;
  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account_id, 'add-account', 'Compte ajouté: +35 crédits', 35);

  return public.account_summary(v_code);
end;
$$;

-- Public resolver used by the assistant when it receives "ref IF654C".
create or replace function public.resolve_short_code(p_ref text)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.code
  from public.account_codes c
  where c.short_code = upper(btrim(p_ref))
  limit 1;
$$;

revoke all on function public.sahbi_new_short_code() from public;
revoke all on function public.resolve_short_code(text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.resolve_short_code(text) to service_role;
  end if;
end;
$$;


-- ===== 0005_short_code_claims.sql =====
-- QR claims: scanning the QR hits /r/<ref> on our site, which records the
-- claim then redirects to WhatsApp. This is the bridge between the QR and the
-- Supabase session.

alter table public.account_codes
  add column if not exists claimed_at timestamptz,
  add column if not exists claim_count int not null default 0;

create or replace function public.claim_short_code(p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text;
  v_claimed timestamptz;
  v_count int;
begin
  update public.account_codes
    set claimed_at = now(), claim_count = claim_count + 1
    where short_code = upper(btrim(p_ref))
    returning code, claimed_at, claim_count into v_code, v_claimed, v_count;

  if v_code is null then
    return null;
  end if;

  return jsonb_build_object(
    'code', v_code,
    'claimedAt', v_claimed,
    'claimCount', v_count
  );
end;
$$;

revoke all on function public.claim_short_code(text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.claim_short_code(text) to service_role;
  end if;
end;
$$;


-- ===== 0006_openbot_bridge.sql =====
-- OpenBot bridge: WhatsApp identity, inbound idempotency and billing RPCs.
--
-- Same security model as 0001-0005: RLS enabled with no policies, the server
-- talks through the service-role key only, and the RPCs are executable by
-- service_role only. This migration is idempotent and is NOT applied
-- automatically: review it, then run it in the Supabase SQL editor.

create extension if not exists pgcrypto;

-- One WhatsApp identity per account. phone is the OpenBot sender id.
create table if not exists public.account_identities (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique,
  account_id uuid not null references public.accounts (id) on delete cascade,
  primary_code text not null references public.account_codes (code) on delete cascade,
  platform text not null default 'whatsapp',
  platform_user_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (platform, platform_user_id)
);

create index if not exists account_identities_account_id_idx
  on public.account_identities (account_id);

-- Inbound message claims: one row per OpenBot/WhatsApp message id.
create table if not exists public.inbound_events (
  id uuid primary key default gen_random_uuid(),
  event_id text not null unique,
  message_id text,
  phone text,
  trace_id text,
  status text not null default 'received'
    check (status in ('received', 'processing', 'done', 'failed', 'duplicate')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);

create unique index if not exists inbound_events_message_id_key
  on public.inbound_events (message_id)
  where message_id is not null;

create index if not exists inbound_events_phone_created_at_idx
  on public.inbound_events (phone, created_at desc);

alter table public.account_identities enable row level security;
alter table public.inbound_events enable row level security;

comment on table public.account_identities is
  'WhatsApp sender -> Sahbi account mapping. RLS enabled with no policies: service role only.';
comment on table public.inbound_events is
  'Idempotency ledger for inbound OpenBot/WhatsApp messages. Service role only.';

-- Links a WhatsApp number to an account via a CONNECT code or a short ref.
create or replace function public.link_whatsapp_to_account(
  p_phone text,
  p_connect_code_or_ref text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone text := btrim(coalesce(p_phone, ''));
  v_input text := btrim(coalesce(p_connect_code_or_ref, ''));
  v_ref text := upper(regexp_replace(btrim(coalesce(p_connect_code_or_ref, '')), '^REF[\s:_-]*', '', 'i'));
  v_code text;
  v_account_id uuid;
  v_summary jsonb;
  v_short text;
begin
  if length(regexp_replace(v_phone, '\D', '', 'g')) < 6 then
    raise exception 'Numéro de téléphone invalide.';
  end if;
  if v_input = '' then
    raise exception 'Code CONNECT ou ref requis.';
  end if;

  -- A 6-character ref (e.g. IF654C) resolves to its full session code through
  -- the canonical resolver. Note: 0004/0005 give short refs no expiry or
  -- consumed state (claim_short_code only records scans), so there is nothing
  -- else to validate here.
  if v_ref ~ '^[A-Z0-9]{6}$' then
    v_code := public.resolve_short_code(v_ref);
  end if;

  if v_code is null then
    if length(v_input) <= 8 and v_input !~* '^CONNECT:' then
      raise exception 'Référence inconnue.';
    end if;
    v_code := public.sahbi_normalize_code(v_input);
  end if;

  if v_code is null or length(v_code) < 12 then
    raise exception 'Code de session invalide.';
  end if;

  v_summary := public.open_account_session(v_code, null);

  select c.account_id into v_account_id from public.account_codes c where c.code = v_code;
  if v_account_id is null then
    raise exception 'Compte introuvable pour ce code.';
  end if;

  insert into public.account_identities
    (phone, account_id, primary_code, platform, platform_user_id)
  values
    (v_phone, v_account_id, v_code, 'whatsapp', v_phone)
  on conflict (phone) do update
    set account_id = excluded.account_id,
        primary_code = excluded.primary_code,
        platform = excluded.platform,
        platform_user_id = excluded.platform_user_id,
        updated_at = now();

  select c.short_code into v_short from public.account_codes c where c.code = v_code;

  return jsonb_build_object(
    'linked', true,
    'phone', v_phone,
    'accountId', v_account_id,
    'shortCode', v_short,
    'credits', (v_summary #>> '{account,credits}')::int
  );
end;
$$;

-- Charges one OpenBot turn, idempotent on the message id.
create or replace function public.consume_openbot_usage(
  p_phone text,
  p_tokens int,
  p_model text,
  p_agent_name text,
  p_message_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone text := btrim(coalesce(p_phone, ''));
  v_message_id text := nullif(btrim(coalesce(p_message_id, '')), '');
  v_event_id text;
  v_identity public.account_identities%rowtype;
  v_user_id uuid;
  v_summary jsonb;
  v_existing_status text;
  v_inserted uuid;
begin
  if v_phone = '' then
    raise exception 'Numéro requis.';
  end if;
  if p_tokens is null or p_tokens <= 0 then
    raise exception 'Tokens invalides.';
  end if;

  select * into v_identity from public.account_identities where phone = v_phone;
  if not found then
    raise exception 'Numéro non lié à un compte.';
  end if;

  if v_message_id is not null then
    v_event_id := 'wa:' || v_message_id;
    select status into v_existing_status
    from public.inbound_events where event_id = v_event_id;

    if v_existing_status in ('processing', 'done', 'duplicate') then
      return jsonb_build_object('duplicate', true, 'messageId', v_message_id);
    end if;

    if v_existing_status = 'failed' then
      update public.inbound_events
        set status = 'processing', processed_at = null
        where event_id = v_event_id;
    else
      insert into public.inbound_events (event_id, message_id, phone, status, payload)
      values (
        v_event_id,
        v_message_id,
        v_phone,
        'processing',
        jsonb_build_object('model', p_model, 'agent', p_agent_name, 'tokens', p_tokens)
      )
      on conflict (event_id) do nothing
      returning id into v_inserted;

      if v_inserted is null then
        return jsonb_build_object('duplicate', true, 'messageId', v_message_id);
      end if;
    end if;
  end if;

  insert into public.users (phone) values (v_phone)
  on conflict (phone) do update set updated_at = now()
  returning id into v_user_id;

  begin
    if v_message_id is not null then
      insert into public.messages (user_id, wa_message_id, role, content, model, trace_id)
      values (
        v_user_id,
        v_message_id,
        'assistant',
        'OpenBot usage: ' || p_tokens || ' tokens',
        nullif(btrim(coalesce(p_model, '')), ''),
        v_message_id
      );
    end if;

    v_summary := public.record_token_usage(
      v_identity.primary_code,
      p_tokens,
      coalesce(nullif(btrim(coalesce(p_agent_name, '')), ''), 'OpenBot')
        || ' / ' || coalesce(nullif(btrim(coalesce(p_model, '')), ''), 'model')
    );
  exception when others then
    if v_event_id is not null then
      update public.inbound_events
        set status = 'failed', processed_at = now()
        where event_id = v_event_id;
    end if;
    raise;
  end;

  if v_event_id is not null then
    update public.inbound_events
      set status = 'done', processed_at = now()
      where event_id = v_event_id;
  end if;

  return jsonb_build_object(
    'charged', true,
    'credits', (v_summary #>> '{account,credits}')::int,
    'tokens', p_tokens
  );
end;
$$;

revoke all on function public.link_whatsapp_to_account(text, text) from public;
revoke all on function public.consume_openbot_usage(text, int, text, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.link_whatsapp_to_account(text, text) to service_role;
    grant execute on function public.consume_openbot_usage(text, int, text, text, text) to service_role;
  end if;
end;
$$;


-- ===== 0007_referral_host_and_identity_rewards.sql =====
-- Host referral rewards and identity linking.
--
-- +75 credits for the host when a referred person opens/links an account,
-- +35 credits when an account links a new identity (Gmail, GitHub...).
-- Both rewards are idempotent and granted by the server, never by a button.
--
-- Review, then run in the Supabase SQL editor. The migration is idempotent.

create extension if not exists pgcrypto;

-- One row per linked identity. The unique keys are the reward idempotency.
create table if not exists public.account_linked_identities (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  provider text not null,
  identifier text not null,
  verified_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (account_id, provider),
  unique (provider, identifier)
);

create index if not exists account_linked_identities_account_id_idx
  on public.account_linked_identities (account_id);

-- One row per host/referred pair: the +75 can never be granted twice.
create table if not exists public.referral_rewards (
  id uuid primary key default gen_random_uuid(),
  host_account_id uuid not null references public.accounts (id) on delete cascade,
  referred_account_id uuid not null references public.accounts (id) on delete cascade,
  referral_code text not null,
  amount int not null default 75 check (amount > 0),
  created_at timestamptz not null default now(),
  unique (host_account_id, referred_account_id)
);

create index if not exists referral_rewards_host_idx
  on public.referral_rewards (host_account_id);

alter table public.account_linked_identities enable row level security;
alter table public.referral_rewards enable row level security;

comment on table public.account_linked_identities is
  'Linked identities (Gmail, GitHub...). RLS enabled, no policies: service role only.';
comment on table public.referral_rewards is
  'Host referral ledger (+75 once per host/referred pair). Service role only.';

-- Grants +75 to the host exactly once for a referred account.
create or replace function public.grant_referral_reward(
  p_host_account_id uuid,
  p_referred_account_id uuid,
  p_referral_code text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if p_host_account_id is null
     or p_referred_account_id is null
     or p_host_account_id = p_referred_account_id then
    return false;
  end if;

  insert into public.referral_rewards
    (host_account_id, referred_account_id, referral_code, amount)
  values
    (p_host_account_id, p_referred_account_id, coalesce(p_referral_code, ''), 75)
  on conflict (host_account_id, referred_account_id) do nothing
  returning id into v_id;

  if v_id is null then
    return false;
  end if;

  update public.accounts
    set credits = credits + 75, updated_at = now()
    where id = p_host_account_id;
  insert into public.credit_entries (account_id, kind, label, amount)
    values (p_host_account_id, 'referral', 'Ami hébergé: +75 crédits', 75);

  return true;
end;
$$;

revoke all on function public.grant_referral_reward(uuid, uuid, text) from public;

-- Opens a session and processes the host referral for existing accounts too.
create or replace function public.open_account_session(
  p_code text,
  p_referral text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account public.accounts%rowtype;
  v_inviter uuid;
  v_referral text := upper(btrim(coalesce(p_referral, '')));
begin
  if v_code is null or length(v_code) < 12 then
    raise exception 'Code de session invalide.';
  end if;

  select a.* into v_account
  from public.accounts a
  join public.account_codes c on c.account_id = a.id
  where c.code = v_code;

  if found then
    if v_referral <> '' then
      select a.id into v_inviter
      from public.accounts a
      where a.referral_code = v_referral
      limit 1;
      if v_inviter is not null then
        perform public.grant_referral_reward(v_inviter, v_account.id, v_referral);
      end if;
    end if;
    return public.account_summary(v_code);
  end if;

  insert into public.accounts default values returning * into v_account;
  insert into public.account_codes (code, account_id, is_primary, short_code)
    values (v_code, v_account.id, true, public.sahbi_new_short_code());
  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account.id, 'welcome', 'Bienvenue: 200 crédits offerts', 200);

  if v_referral <> '' then
    select a.id into v_inviter
    from public.accounts a
    where a.referral_code = v_referral
    limit 1;

    if v_inviter is not null then
      perform public.grant_referral_reward(v_inviter, v_account.id, v_referral);
      update public.accounts set referred_by = v_inviter where id = v_account.id;
    end if;
  end if;

  return public.account_summary(v_code);
end;
$$;

-- Links an identity (Gmail, GitHub...) and grants +35 the first time only.
create or replace function public.link_account_identity(
  p_code text,
  p_provider text,
  p_identifier text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account_id uuid;
  v_identity_id uuid;
  v_credits int;
  v_identities jsonb;
  v_provider text := lower(btrim(coalesce(p_provider, '')));
  v_identifier text := btrim(coalesce(p_identifier, ''));
begin
  if v_provider = '' or v_identifier = '' then
    raise exception 'Provider et identifiant requis.';
  end if;

  select c.account_id into v_account_id
  from public.account_codes c where c.code = v_code;
  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  insert into public.account_linked_identities (account_id, provider, identifier)
  values (v_account_id, v_provider, v_identifier)
  on conflict (account_id, provider) do nothing
  returning id into v_identity_id;

  if v_identity_id is not null then
    update public.accounts
      set credits = credits + 35, updated_at = now()
      where id = v_account_id;
    insert into public.credit_entries (account_id, kind, label, amount)
      values (v_account_id, 'add-account', 'Compte lié (' || v_provider || '): +35 crédits', 35);
  end if;

  select credits into v_credits from public.accounts where id = v_account_id;
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'provider', provider,
        'identifier', identifier,
        'verifiedAt', verified_at
      ) order by created_at
    ),
    '[]'::jsonb
  ) into v_identities
  from public.account_linked_identities
  where account_id = v_account_id;

  return jsonb_build_object(
    'linked', v_identity_id is not null,
    'alreadyLinked', v_identity_id is null,
    'credits', v_credits,
    'identities', v_identities
  );
exception when unique_violation then
  raise exception 'Cette identité est déjà liée à un autre compte.';
end;
$$;

-- Same as 0006, but forwards the optional host referral.
drop function if exists public.link_whatsapp_to_account(text, text);

create or replace function public.link_whatsapp_to_account(
  p_phone text,
  p_connect_code_or_ref text,
  p_referral text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone text := btrim(coalesce(p_phone, ''));
  v_input text := btrim(coalesce(p_connect_code_or_ref, ''));
  v_ref text := upper(regexp_replace(btrim(coalesce(p_connect_code_or_ref, '')), '^REF[\s:_-]*', '', 'i'));
  v_code text;
  v_account_id uuid;
  v_summary jsonb;
  v_short text;
begin
  if length(regexp_replace(v_phone, '\D', '', 'g')) < 6 then
    raise exception 'Numéro de téléphone invalide.';
  end if;
  if v_input = '' then
    raise exception 'Code CONNECT ou ref requis.';
  end if;

  if v_ref ~ '^[A-Z0-9]{6}$' then
    v_code := public.resolve_short_code(v_ref);
  end if;

  if v_code is null then
    if length(v_input) <= 8 and v_input !~* '^CONNECT:' then
      raise exception 'Référence inconnue.';
    end if;
    v_code := public.sahbi_normalize_code(v_input);
  end if;

  if v_code is null or length(v_code) < 12 then
    raise exception 'Code de session invalide.';
  end if;

  v_summary := public.open_account_session(
    v_code,
    nullif(btrim(coalesce(p_referral, '')), '')
  );

  select c.account_id into v_account_id from public.account_codes c where c.code = v_code;
  if v_account_id is null then
    raise exception 'Compte introuvable pour ce code.';
  end if;

  insert into public.account_identities
    (phone, account_id, primary_code, platform, platform_user_id)
  values
    (v_phone, v_account_id, v_code, 'whatsapp', v_phone)
  on conflict (phone) do update
    set account_id = excluded.account_id,
        primary_code = excluded.primary_code,
        platform = excluded.platform,
        platform_user_id = excluded.platform_user_id,
        updated_at = now();

  select c.short_code into v_short from public.account_codes c where c.code = v_code;

  return jsonb_build_object(
    'linked', true,
    'phone', v_phone,
    'accountId', v_account_id,
    'shortCode', v_short,
    'credits', (v_summary #>> '{account,credits}')::int
  );
end;
$$;

revoke all on function public.link_account_identity(text, text, text) from public;
revoke all on function public.link_whatsapp_to_account(text, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.grant_referral_reward(uuid, uuid, text) to service_role;
    grant execute on function public.link_account_identity(text, text, text) to service_role;
    grant execute on function public.link_whatsapp_to_account(text, text, text) to service_role;
  end if;
end;
$$;


-- ===== 0008_qualified_referrals_and_whatsapp_identity.sql =====
-- Qualified referrals + verified WhatsApp identity.
--
-- Fast option (no external email provider):
--  * +35 is granted only when the real WhatsApp number is linked by OpenBot.
--  * +75 for the host is recorded as pending, then paid when the referred
--    account verifies its WhatsApp identity.
--
-- Review, then run in the Supabase SQL editor. Idempotent.

alter table public.referral_rewards
  add column if not exists status text not null default 'qualified'
    check (status in ('pending', 'qualified')),
  add column if not exists qualified_at timestamptz;

-- The 0007 helper paid immediately; 0008 replaces it with pending + qualify.
drop function if exists public.grant_referral_reward(uuid, uuid, text);

-- Records a pending reward (no credit yet).
create or replace function public.record_pending_referral(
  p_host_account_id uuid,
  p_referred_account_id uuid,
  p_referral_code text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if p_host_account_id is null
     or p_referred_account_id is null
     or p_host_account_id = p_referred_account_id then
    return false;
  end if;

  insert into public.referral_rewards
    (host_account_id, referred_account_id, referral_code, amount, status)
  values
    (p_host_account_id, p_referred_account_id, coalesce(p_referral_code, ''), 75, 'pending')
  on conflict (host_account_id, referred_account_id) do nothing
  returning id into v_id;

  return v_id is not null;
end;
$$;

-- Pays every pending reward for a referred account that just verified itself.
create or replace function public.qualify_referral_rewards(p_referred_account_id uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row record;
  v_count int := 0;
begin
  for v_row in
    select id, host_account_id
    from public.referral_rewards
    where referred_account_id = p_referred_account_id
      and status = 'pending'
    for update
  loop
    update public.referral_rewards
      set status = 'qualified', qualified_at = now()
      where id = v_row.id and status = 'pending';
    if found then
      update public.accounts
        set credits = credits + 75, updated_at = now()
        where id = v_row.host_account_id;
      insert into public.credit_entries (account_id, kind, label, amount)
        values (v_row.host_account_id, 'referral', 'Ami hébergé: +75 crédits', 75);
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

-- Opens a session; a host referral is now recorded as pending.
create or replace function public.open_account_session(
  p_code text,
  p_referral text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account public.accounts%rowtype;
  v_inviter uuid;
  v_referral text := upper(btrim(coalesce(p_referral, '')));
begin
  if v_code is null or length(v_code) < 12 then
    raise exception 'Code de session invalide.';
  end if;

  select a.* into v_account
  from public.accounts a
  join public.account_codes c on c.account_id = a.id
  where c.code = v_code;

  if found then
    if v_referral <> '' then
      select a.id into v_inviter
      from public.accounts a
      where a.referral_code = v_referral
      limit 1;
      if v_inviter is not null then
        perform public.record_pending_referral(v_inviter, v_account.id, v_referral);
      end if;
    end if;
    return public.account_summary(v_code);
  end if;

  insert into public.accounts default values returning * into v_account;
  insert into public.account_codes (code, account_id, is_primary, short_code)
    values (v_code, v_account.id, true, public.sahbi_new_short_code());
  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account.id, 'welcome', 'Bienvenue: 200 crédits offerts', 200);

  if v_referral <> '' then
    select a.id into v_inviter
    from public.accounts a
    where a.referral_code = v_referral
    limit 1;

    if v_inviter is not null then
      perform public.record_pending_referral(v_inviter, v_account.id, v_referral);
      update public.accounts set referred_by = v_inviter where id = v_account.id;
    end if;
  end if;

  return public.account_summary(v_code);
end;
$$;

-- Links an identity (+35 once) and qualifies pending referrals.
create or replace function public.link_account_identity(
  p_code text,
  p_provider text,
  p_identifier text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account_id uuid;
  v_identity_id uuid;
  v_credits int;
  v_identities jsonb;
  v_provider text := lower(btrim(coalesce(p_provider, '')));
  v_identifier text := btrim(coalesce(p_identifier, ''));
begin
  if v_provider = '' or v_identifier = '' then
    raise exception 'Provider et identifiant requis.';
  end if;

  select c.account_id into v_account_id
  from public.account_codes c where c.code = v_code;
  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  insert into public.account_linked_identities (account_id, provider, identifier)
  values (v_account_id, v_provider, v_identifier)
  on conflict (account_id, provider) do nothing
  returning id into v_identity_id;

  if v_identity_id is not null then
    update public.accounts
      set credits = credits + 35, updated_at = now()
      where id = v_account_id;
    insert into public.credit_entries (account_id, kind, label, amount)
      values (v_account_id, 'add-account', 'Compte lié (' || v_provider || '): +35 crédits', 35);
  end if;

  -- Verified identity: pay the host's pending referral now.
  perform public.qualify_referral_rewards(v_account_id);

  select credits into v_credits from public.accounts where id = v_account_id;
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'provider', provider,
        'identifier', identifier,
        'verifiedAt', verified_at
      ) order by created_at
    ),
    '[]'::jsonb
  ) into v_identities
  from public.account_linked_identities
  where account_id = v_account_id;

  return jsonb_build_object(
    'linked', v_identity_id is not null,
    'alreadyLinked', v_identity_id is null,
    'credits', v_credits,
    'identities', v_identities
  );
exception when unique_violation then
  raise exception 'Cette identité est déjà liée à un autre compte.';
end;
$$;

-- Link via an explicit CONNECT code/ref (keeps the 0007 signature).
create or replace function public.link_whatsapp_to_account(
  p_phone text,
  p_connect_code_or_ref text,
  p_referral text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone text := btrim(coalesce(p_phone, ''));
  v_input text := btrim(coalesce(p_connect_code_or_ref, ''));
  v_ref text := upper(regexp_replace(btrim(coalesce(p_connect_code_or_ref, '')), '^REF[\s:_-]*', '', 'i'));
  v_code text;
  v_account_id uuid;
  v_short text;
  v_credits int;
begin
  if length(regexp_replace(v_phone, '\D', '', 'g')) < 6 then
    raise exception 'Numéro de téléphone invalide.';
  end if;
  if v_input = '' then
    raise exception 'Code CONNECT ou ref requis.';
  end if;

  if v_ref ~ '^[A-Z0-9]{6}$' then
    v_code := public.resolve_short_code(v_ref);
  end if;

  if v_code is null then
    if length(v_input) <= 8 and v_input !~* '^CONNECT:' then
      raise exception 'Référence inconnue.';
    end if;
    v_code := public.sahbi_normalize_code(v_input);
  end if;

  if v_code is null or length(v_code) < 12 then
    raise exception 'Code de session invalide.';
  end if;

  perform public.open_account_session(
    v_code,
    nullif(btrim(coalesce(p_referral, '')), '')
  );

  select c.account_id into v_account_id from public.account_codes c where c.code = v_code;
  if v_account_id is null then
    raise exception 'Compte introuvable pour ce code.';
  end if;

  insert into public.account_identities
    (phone, account_id, primary_code, platform, platform_user_id)
  values
    (v_phone, v_account_id, v_code, 'whatsapp', v_phone)
  on conflict (phone) do update
    set account_id = excluded.account_id,
        primary_code = excluded.primary_code,
        platform = excluded.platform,
        platform_user_id = excluded.platform_user_id,
        updated_at = now();

  -- Verified WhatsApp identity: +35 once and qualifies the host referral.
  perform public.link_account_identity(v_code, 'whatsapp', v_phone);

  select c.short_code into v_short from public.account_codes c where c.code = v_code;
  select credits into v_credits from public.accounts where id = v_account_id;

  return jsonb_build_object(
    'linked', true,
    'phone', v_phone,
    'accountId', v_account_id,
    'shortCode', v_short,
    'credits', v_credits
  );
end;
$$;

-- No code needed: creates (or reuses) the account of this WhatsApp number.
create or replace function public.open_whatsapp_account(
  p_phone text,
  p_referral text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone text := btrim(coalesce(p_phone, ''));
  v_identity public.account_identities%rowtype;
  v_code text;
  v_account_id uuid;
  v_short text;
  v_credits int;
begin
  if length(regexp_replace(v_phone, '\D', '', 'g')) < 6 then
    raise exception 'Numéro de téléphone invalide.';
  end if;

  select * into v_identity from public.account_identities where phone = v_phone;

  if found then
    v_code := v_identity.primary_code;
    v_account_id := v_identity.account_id;
    if nullif(btrim(coalesce(p_referral, '')), '') is not null then
      perform public.open_account_session(v_code, p_referral);
    end if;
  else
    v_code := 'CONNECT:' || replace(gen_random_uuid()::text, '-', '');
    perform public.open_account_session(v_code, p_referral);
    select c.account_id into v_account_id from public.account_codes c where c.code = v_code;
    insert into public.account_identities
      (phone, account_id, primary_code, platform, platform_user_id)
    values
      (v_phone, v_account_id, v_code, 'whatsapp', v_phone)
    on conflict (phone) do update
      set account_id = excluded.account_id,
          primary_code = excluded.primary_code,
          updated_at = now();
  end if;

  perform public.link_account_identity(v_code, 'whatsapp', v_phone);

  select c.short_code into v_short from public.account_codes c where c.code = v_code;
  select credits into v_credits from public.accounts where id = v_account_id;

  return jsonb_build_object(
    'linked', true,
    'phone', v_phone,
    'accountId', v_account_id,
    'shortCode', v_short,
    'credits', v_credits
  );
end;
$$;

revoke all on function public.record_pending_referral(uuid, uuid, text) from public;
revoke all on function public.qualify_referral_rewards(uuid) from public;
revoke all on function public.open_whatsapp_account(text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.record_pending_referral(uuid, uuid, text) to service_role;
    grant execute on function public.qualify_referral_rewards(uuid) to service_role;
    grant execute on function public.open_whatsapp_account(text, text) to service_role;
  end if;
end;
$$;


-- ===== 0009_invite_codes.sql =====
-- Invitation codes minted from the soon page (SAHBI-XXXXXX, same format as
-- accounts.referral_code). One row per minted code, linked back to the
-- platform account it was minted from. RLS stays locked (no policies):
-- only the mint-invit Edge Function talks to this table, through the
-- service-role key that lives inside Supabase, never in the browser.

create table if not exists public.invit_codes (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  parent_code text not null,
  account_id uuid references public.accounts (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists invit_codes_account_id_idx
  on public.invit_codes (account_id);

alter table public.invit_codes enable row level security;


-- ===== 0010_invite_codes_referral_fallback.sql =====
-- Invit codes as platform referrals.
--
-- open_account_session (0008) only resolves a host referral against
-- accounts.referral_code. Codes minted by the mint-invit Edge Function
-- live in public.invit_codes instead, so a friend arriving with an invit
-- code got no host credit and no link. This migration keeps the 0008
-- function byte-for-byte identical except for one fallback in each
-- branch: when no account matches the referral code, resolve it against
-- invit_codes and credit that code's account (the chain root).

create or replace function public.open_account_session(
  p_code text,
  p_referral text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account public.accounts%rowtype;
  v_inviter uuid;
  v_referral text := upper(btrim(coalesce(p_referral, '')));
begin
  if v_code is null or length(v_code) < 12 then
    raise exception 'Code de session invalide.';
  end if;

  select a.* into v_account
  from public.accounts a
  join public.account_codes c on c.account_id = a.id
  where c.code = v_code;

  if found then
    if v_referral <> '' then
      select a.id into v_inviter
      from public.accounts a
      where a.referral_code = v_referral
      limit 1;
      if v_inviter is null then
        select i.account_id into v_inviter
        from public.invit_codes i
        where i.code = v_referral and i.account_id is not null
        limit 1;
      end if;
      if v_inviter is not null then
        perform public.record_pending_referral(v_inviter, v_account.id, v_referral);
      end if;
    end if;
    return public.account_summary(v_code);
  end if;

  insert into public.accounts default values returning * into v_account;
  insert into public.account_codes (code, account_id, is_primary, short_code)
    values (v_code, v_account.id, true, public.sahbi_new_short_code());
  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account.id, 'welcome', 'Bienvenue: 200 crédits offerts', 200);

  if v_referral <> '' then
    select a.id into v_inviter
    from public.accounts a
    where a.referral_code = v_referral
    limit 1;
    if v_inviter is null then
      select i.account_id into v_inviter
      from public.invit_codes i
      where i.code = v_referral and i.account_id is not null
      limit 1;
    end if;

    if v_inviter is not null then
      perform public.record_pending_referral(v_inviter, v_account.id, v_referral);
      update public.accounts set referred_by = v_inviter where id = v_account.id;
    end if;
  end if;

  return public.account_summary(v_code);
end;
$$;

revoke all on function public.open_account_session(text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.open_account_session(text, text) to service_role;
  end if;
end;
$$;


-- ===== 0011_invite_one_child_per_parent.sql =====
-- One parent -> one child, enforced by the database itself.
--
-- Test mints from the first (always-new) function version left several
-- children for the same parent_code. Keep only the earliest child per
-- parent, then add the unique constraint so the race is impossible:
-- the mint-invit function catches the constraint and returns the
-- already-stored child instead.

with ranked as (
  select
    id,
    row_number() over (
      partition by parent_code
      order by created_at asc, id asc
    ) as rn
  from public.invit_codes
)
delete from public.invit_codes i
using ranked r
where i.id = r.id and r.rn > 1;

alter table public.invit_codes
  add constraint invit_codes_parent_code_unique unique (parent_code);


-- ===== 0012_waitlist_requests.sql =====
-- Public waitlist for the soon page ("Je n'ai pas de code").
-- One row per WhatsApp phone number. The static site writes only through
-- the waitlist-request Edge Function (service role inside Supabase);
-- this table stays RLS-locked with no public policies.

create table if not exists public.waitlist_requests (
  id uuid primary key default gen_random_uuid(),
  phone text unique not null,
  email text,
  usage_type text not null check (
    usage_type in ('personnel', 'professionnel', 'equipe', 'autre')
  ),
  status text not null default 'pending' check (
    status in ('pending', 'invited', 'approved', 'rejected')
  ),
  source text not null default 'website',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists waitlist_requests_status_idx
  on public.waitlist_requests (status, created_at);

alter table public.waitlist_requests enable row level security;


-- ===== 0013_user_integrations.sql =====
-- External app links (Gmail/GitHub/…) with a one-time +35 bonus.
--
-- Foundation only: the provider OAuth pages land later. Until then the
-- WhatsApp bot answers link-status questions from this table, and the
-- bonus RPC below is the single path that can grant the +35.
-- RLS stays locked (no policies): only the server (service role)
-- reads or writes these rows.

-- Widen the credit ledger kinds with 'integration' (drop whatever
-- check constraint currently guards kind, then re-add the full list).
do $$
declare
  r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid = 'public.credit_entries'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%welcome%'
  loop
    execute format('alter table public.credit_entries drop constraint %I', r.conname);
  end loop;
end;
$$;

alter table public.credit_entries
  add constraint credit_entries_kind_check check (
    kind in ('welcome', 'add-account', 'referral', 'usage', 'integration', 'purchase')
  );

create table if not exists public.user_integrations (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  provider text not null check (provider in ('gmail', 'github', 'outlook', 'notion')),
  provider_subject text not null,
  status text not null default 'linked' check (status in ('linked', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, provider),
  unique (provider, provider_subject)
);

create index if not exists user_integrations_account_idx
  on public.user_integrations (account_id);

alter table public.user_integrations enable row level security;

-- Links a provider identity to an account and grants +35 exactly once
-- per (account, provider). Re-linking the same provider is a no-op.
create or replace function public.link_account_integration(
  p_code text,
  p_provider text,
  p_subject text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_account_id uuid;
  v_provider text := lower(btrim(coalesce(p_provider, '')));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_existing boolean;
begin
  if v_provider not in ('gmail', 'github', 'outlook', 'notion') or v_subject = '' then
    raise exception 'Intégration invalide.';
  end if;

  select c.account_id into v_account_id
  from public.account_codes c
  where c.code = public.sahbi_normalize_code(p_code);
  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  -- Same provider subject already bound to another account: refuse.
  if exists (
    select 1 from public.user_integrations
    where provider = v_provider
      and provider_subject = v_subject
      and account_id <> v_account_id
  ) then
    raise exception 'Ce compte externe est déjà lié à un autre compte.';
  end if;

  select exists (
    select 1 from public.user_integrations
    where account_id = v_account_id and provider = v_provider
  ) into v_existing;

  if not v_existing then
    insert into public.user_integrations (account_id, provider, provider_subject)
    values (v_account_id, v_provider, v_subject);

    insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account_id, 'integration', 'Intégration liée: +35 crédits', 35);
    update public.accounts
    set credits = credits + 35, updated_at = now()
    where id = v_account_id;
  end if;

  return public.account_summary(public.sahbi_normalize_code(p_code));
end;
$$;

revoke all on function public.link_account_integration(text, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.link_account_integration(text, text, text) to service_role;
  end if;
end;
$$;


-- ===== 0015_composio_sessions.sql =====
-- Composio per-user sessions.
--
-- One Composio session per Sahbi user: every tool call runs as that user's
-- own connected accounts, never the owner's. Service role only.

create table if not exists public.composio_sessions (
  user_id uuid primary key references public.users (id) on delete cascade,
  session_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.composio_sessions enable row level security;

comment on table public.composio_sessions is
  'Composio session per Sahbi user (identity isolation). Service role only.';


-- ===== 0016_per_user_integrations_harden.sql =====
-- Per-user external integrations, hardened (0016).
--
-- Audit 2026-12-10 (live project compared against both local folders):
--   * composio_sessions (0015) existed only in the original folder and was
--     never applied to the live database, while src/lib/composio/sessions.ts
--     already writes to it. Recreated here idempotently so applying this
--     single file fixes the live gap.
--   * user_integrations only allowed gmail/github/outlook/notion. Canva is
--     now a per-user Composio connection like the others (the old single-row
--     global Canva OAuth tables canva_tokens / canva_oauth_pending were
--     referenced by code but created by no migration; the global flow is
--     retired, so those tables are intentionally NOT created here).
--   * The +35 bonus RPC is widened to the curated provider list below.
--     link_account_integration stays the single grant path (server only).
-- RLS stays locked (no policies): only the service role reads or writes.

create table if not exists public.composio_sessions (
  user_id uuid primary key references public.users (id) on delete cascade,
  session_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.composio_sessions enable row level security;

comment on table public.composio_sessions is
  'Composio session per Sahbi user (identity isolation). Service role only.';

-- Widen credit ledger kinds with 'integration' if 0013 was never applied here.
do $$
declare
  r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid = 'public.credit_entries'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%welcome%'
  loop
    execute format('alter table public.credit_entries drop constraint %I', r.conname);
  end loop;
end;
$$;

alter table public.credit_entries
  add constraint credit_entries_kind_check check (
    kind in ('welcome', 'add-account', 'referral', 'usage', 'integration', 'purchase')
  );

-- Widen the integration provider list (adds canva, slack, google_calendar,
-- google_drive to the original four).
do $$
declare
  r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid = 'public.user_integrations'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%gmail%'
  loop
    execute format('alter table public.user_integrations drop constraint %I', r.conname);
  end loop;
end;
$$;

alter table public.user_integrations
  add constraint user_integrations_provider_check check (
    provider in (
      'gmail', 'github', 'outlook', 'notion',
      'canva', 'slack', 'google_calendar', 'google_drive'
    )
  );

-- Same grant path as 0013, widened provider list. Idempotent per
-- (account, provider): re-linking grants nothing twice.
create or replace function public.link_account_integration(
  p_code text,
  p_provider text,
  p_subject text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_account_id uuid;
  v_provider text := lower(btrim(coalesce(p_provider, '')));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_existing boolean;
begin
  if v_provider not in (
       'gmail', 'github', 'outlook', 'notion',
       'canva', 'slack', 'google_calendar', 'google_drive'
     )
     or v_subject = '' then
    raise exception 'Intégration invalide.';
  end if;

  select c.account_id into v_account_id
  from public.account_codes c
  where c.code = public.sahbi_normalize_code(p_code);
  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  -- Same provider subject already bound to another account: refuse.
  if exists (
    select 1 from public.user_integrations
    where provider = v_provider
      and provider_subject = v_subject
      and account_id <> v_account_id
  ) then
    raise exception 'Ce compte externe est déjà lié à un autre compte.';
  end if;

  select exists (
    select 1 from public.user_integrations
    where account_id = v_account_id and provider = v_provider
  ) into v_existing;

  if not v_existing then
    insert into public.user_integrations (account_id, provider, provider_subject)
    values (v_account_id, v_provider, v_subject);

    insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account_id, 'integration', 'Intégration liée: +35 crédits', 35);
    update public.accounts
    set credits = credits + 35, updated_at = now()
    where id = v_account_id;
  end if;

  return public.account_summary(public.sahbi_normalize_code(p_code));
end;
$$;

revoke all on function public.link_account_integration(text, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.link_account_integration(text, text, text) to service_role;
  end if;
end;
$$;


-- ===== 0017_user_pages.sql =====
-- Index of pages published for each user on the Cloudflare pages worker.
--
-- The page itself lives in Cloudflare KV (served at SAHBI_PAGES_BASE_URL);
-- this table only lists the user's projects so the private dashboard can
-- show them and the owner can find them again. RLS stays locked (no
-- policies): service role only.

create table if not exists public.user_pages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  slug text not null unique,
  kind text not null default 'page' check (kind in ('page', 'dashboard')),
  title text not null default 'Sahbi page',
  url text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists user_pages_user_id_created_at_idx
  on public.user_pages (user_id, created_at desc);

alter table public.user_pages enable row level security;

comment on table public.user_pages is
  'Pages published to the Cloudflare worker per user (links + titles). Service role only; content lives in KV.';


-- ===== 0018_deletion_requests.sql =====
-- Two distinct deletion flows, never merged by accident:
--   kind = 'account'  : full account deletion, reversible for 7 days
--   kind = 'messages' : message history only, the account stays
--
-- The actual erasing is done by SECURITY DEFINER RPCs below (service role
-- only), so a partial failure cannot leave half a user behind by accident.

create table if not exists public.deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users (id) on delete cascade,
  account_id uuid references public.accounts (id) on delete cascade,
  phone text not null,
  kind text not null default 'account' check (kind in ('account', 'messages')),
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'cancelled', 'completed')),
  code_hash text not null,
  attempts int not null default 0,
  requested_at timestamptz not null default now(),
  confirmed_at timestamptz,
  execute_after timestamptz,
  cancelled_at timestamptz,
  completed_at timestamptz
);

create index if not exists deletion_requests_phone_status_idx
  on public.deletion_requests (phone, status);
create index if not exists deletion_requests_status_execute_idx
  on public.deletion_requests (status, execute_after);

alter table public.deletion_requests enable row level security;

comment on table public.deletion_requests is
  'Pending/confirmed full-account or message-history deletions. RLS locked: service role only.';

-- Erases one whole account (credits, codes, identities, messages, memory,
-- jobs, integrations). Cascades do most of it; invit_codes is explicit
-- because its FK is ON DELETE SET NULL.
create or replace function public.delete_account_data(
  p_user_id uuid,
  p_account_id uuid,
  p_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_result jsonb := '{}'::jsonb;
  v_count int;
begin
  if p_user_id is null and p_account_id is null then
    raise exception 'delete_account_data: nothing to delete';
  end if;

  if p_phone is not null then
    delete from public.inbound_events where phone = p_phone;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('inbound_events', v_count);

    delete from public.waitlist_requests where phone = p_phone;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('waitlist_requests', v_count);
  end if;

  if p_account_id is not null then
    delete from public.invit_codes where account_id = p_account_id;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('invit_codes', v_count);

    delete from public.accounts where id = p_account_id;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('accounts', v_count);
  end if;

  if p_user_id is not null then
    delete from public.users where id = p_user_id;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('users', v_count);
  end if;

  return v_result;
end;
$$;

revoke all on function public.delete_account_data(uuid, uuid, text) from public;

-- Message history only: the account, credits, tasks and integrations stay.
create or replace function public.delete_message_history(
  p_user_id uuid,
  p_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_result jsonb := '{}'::jsonb;
  v_count int;
begin
  if p_user_id is not null then
    delete from public.messages where user_id = p_user_id;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('messages', v_count);
  end if;
  if p_phone is not null then
    delete from public.inbound_events where phone = p_phone;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('inbound_events', v_count);
  end if;
  return v_result;
end;
$$;

revoke all on function public.delete_message_history(uuid, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.delete_account_data(uuid, uuid, text) to service_role;
    grant execute on function public.delete_message_history(uuid, text) to service_role;
  end if;
end;
$$;


-- ===== 0019_deletion_hardening.sql =====
-- Hardening of the deletion flows (follow-up to 0018):
--   * one open deletion request per phone (no two cards with two codes)
--   * "delete my account" erases EVERY phone linked to the same account,
--     not just the one that started the request
-- Idempotent; safe to run once in the Supabase SQL editor.

-- 1) Keep only the newest open request per phone, then enforce it.
update public.deletion_requests d
set status = 'cancelled', cancelled_at = now()
where d.status in ('pending', 'confirmed')
  and exists (
    select 1
    from public.deletion_requests newer
    where newer.phone = d.phone
      and newer.status in ('pending', 'confirmed')
      and (newer.requested_at, newer.id) > (d.requested_at, d.id)
  );

create unique index if not exists deletion_requests_one_open_per_phone
  on public.deletion_requests (phone)
  where status in ('pending', 'confirmed');

-- 2) The eraser now covers sibling numbers of the same account.
create or replace function public.delete_account_data(
  p_user_id uuid,
  p_account_id uuid,
  p_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_result jsonb := '{}'::jsonb;
  v_count int;
  v_sibling record;
  v_prev int;
begin
  if p_user_id is null and p_account_id is null then
    raise exception 'delete_account_data: nothing to delete';
  end if;

  if p_phone is not null then
    delete from public.inbound_events where phone = p_phone;
    get diagnostics v_count = row_count;
    v_prev := coalesce((v_result->>'inbound_events')::int, 0);
    v_result := jsonb_set(v_result, '{inbound_events}', to_jsonb(v_prev + v_count));

    delete from public.waitlist_requests where phone = p_phone;
    get diagnostics v_count = row_count;
    v_prev := coalesce((v_result->>'waitlist_requests')::int, 0);
    v_result := jsonb_set(v_result, '{waitlist_requests}', to_jsonb(v_prev + v_count));
  end if;

  if p_account_id is not null then
    -- One account can own several WhatsApp numbers: erase all of them
    -- before the account row (and its identities) disappears.
    for v_sibling in
      select phone from public.account_identities where account_id = p_account_id
    loop
      delete from public.inbound_events where phone = v_sibling.phone;
      get diagnostics v_count = row_count;
      v_prev := coalesce((v_result->>'inbound_events')::int, 0);
      v_result := jsonb_set(v_result, '{inbound_events}', to_jsonb(v_prev + v_count));

      delete from public.waitlist_requests where phone = v_sibling.phone;
      get diagnostics v_count = row_count;
      v_prev := coalesce((v_result->>'waitlist_requests')::int, 0);
      v_result := jsonb_set(v_result, '{waitlist_requests}', to_jsonb(v_prev + v_count));

      delete from public.users where phone = v_sibling.phone;
      get diagnostics v_count = row_count;
      v_prev := coalesce((v_result->>'users')::int, 0);
      v_result := jsonb_set(v_result, '{users}', to_jsonb(v_prev + v_count));
    end loop;

    delete from public.invit_codes where account_id = p_account_id;
    get diagnostics v_count = row_count;
    v_result := jsonb_set(v_result, '{invit_codes}', to_jsonb(v_count));

    delete from public.accounts where id = p_account_id;
    get diagnostics v_count = row_count;
    v_result := jsonb_set(v_result, '{accounts}', to_jsonb(v_count));
  end if;

  if p_user_id is not null then
    delete from public.users where id = p_user_id;
    get diagnostics v_count = row_count;
    v_prev := coalesce((v_result->>'users')::int, 0);
    v_result := jsonb_set(v_result, '{users}', to_jsonb(v_prev + v_count));
  end if;

  return v_result;
end;
$$;

revoke all on function public.delete_account_data(uuid, uuid, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.delete_account_data(uuid, uuid, text) to service_role;
  end if;
end;
$$;


-- ===== 0020_user_pages_html.sql =====
-- Keep the published HTML so a page can be edited in place later.
-- The KV copy stays the source served to users; this column is the bot's
-- working copy, readable only by the service role.

alter table public.user_pages add column if not exists html text;
alter table public.user_pages add column if not exists base_url text;

comment on column public.user_pages.html is
  'Last published HTML of this page (service role only), used to edit it in place.';
comment on column public.user_pages.base_url is
  'Host that stored the page (my.sahbi.tn/cloud or agent.sahbi.tn/cloud).';


