-- Sahbi combined migrations (generated 2026-12-13): all numbered files in order.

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



-- ===== 0021_action_logs.sql =====
-- 0021_action_logs.sql
--
-- Deterministic action ledger: ONE row per real action the server executed
-- (email sent, page published, task created, app connected...). It is the
-- single source of truth the brain reads before answering, so it can never
-- deny or invent an action: pending/accepted states live in action_approvals,
-- completed/failed states live here.
--
-- The unified brain also uses scheduled_jobs for background work: extend the
-- allowed kinds without recreating the table.

create table if not exists public.action_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  -- Short machine kind: email, page, task, app_connect, app_execute, search...
  kind text not null,
  status text not null default 'completed'
    check (status in ('pending', 'completed', 'failed', 'cancelled')),
  -- Human-readable one-liner injected into the next turn's context.
  summary text not null,
  -- Tool or deterministic flow that performed it (audit trail).
  tool text,
  payload jsonb,
  result jsonb,
  error text,
  approval_id uuid references public.action_approvals (approval_id) on delete set null,
  trace_id text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- Every context build reads the last N actions of ONE user: this index is the
-- hot path (and mirrors messages_user_id_created_at_idx).
create index if not exists action_logs_user_id_created_at_idx
  on public.action_logs (user_id, created_at desc);

-- Pending rows are swept by idempotency/cleanup jobs.
create index if not exists action_logs_status_created_at_idx
  on public.action_logs (status, created_at);

-- Service-role only, like every other table: RLS on, no policies.
alter table public.action_logs enable row level security;

comment on table public.action_logs is
  'Real server-executed actions, read back into the model context. RLS enabled with no policies: service role only.';

-- Background queue: the unified brain returns immediately and hands heavy
-- work (page build/publish, deep research) to the durable job loop.
alter table public.scheduled_jobs drop constraint if exists scheduled_jobs_kind_check;
alter table public.scheduled_jobs
  add constraint scheduled_jobs_kind_check
  check (
    kind in (
      'morning_digest',
      'commitment_reminder',
      'overdue_follow_up',
      'background_task',
      'messages_retention'
    )
  );

-- ===== 0022_bot_config_and_free_plan.sql =====
-- 0022_bot_config_and_free_plan.sql
--
-- Dynamic bot settings + the Free-plan credit rules.
--
--  * bot_config: persona, marketing copy and numeric weights the brain reads
--    at runtime, with a safe fallback in code when a key is missing.
--  * Free plan: 120 welcome credits, +25 per qualified friend, max 4 friends
--    (120 + 4 * 25 = 220 free credits). The +35 identity / extra-code bonus
--    stays a paid-plan perk.
--  * credit_packs: top-up catalogue for the website (max 10 TND per pack).
--  * invitation_requests: the website form that mints a SAHBI-XXXXXX code.
--  * admin_adjust_credits: manual balance change, used to test 5 then 0.
--
-- Same security model as 0001: RLS on, no policies, service role only.
-- Idempotent: review, then run in the Supabase SQL editor.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Bot configuration (persona, copy, weights)
-- ---------------------------------------------------------------------------

create table if not exists public.bot_config (
  key text primary key,
  value jsonb not null,
  category text not null default 'general',
  label text,
  updated_at timestamptz not null default now()
);

alter table public.bot_config enable row level security;

comment on table public.bot_config is
  'Persona, copy and numeric weights read by the bot at runtime. RLS enabled with no policies: service role only.';

-- Whole configuration as one JSON object: { "persona.tone": "...", ... }.
create or replace function public.bot_config_get()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
  from public.bot_config;
$$;

-- Upsert one key (admin endpoint). Returns the stored row.
create or replace function public.bot_config_set(p_key text, p_value jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.bot_config%rowtype;
begin
  if p_key is null or btrim(p_key) = '' then
    raise exception 'Clé de configuration requise.';
  end if;

  insert into public.bot_config (key, value)
  values (btrim(p_key), p_value)
  on conflict (key) do update
    set value = excluded.value,
        updated_at = now()
  returning * into v_row;

  return jsonb_build_object(
    'key', v_row.key,
    'value', v_row.value,
    'updatedAt', v_row.updated_at
  );
end;
$$;

-- Integer setting with a safe fallback: a missing or malformed value never
-- breaks a credit path.
create or replace function public.bot_config_int(p_key text, p_default int)
returns int
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_text text;
begin
  select value #>> '{}' into v_text
  from public.bot_config
  where key = p_key;

  if v_text is null or v_text !~ '^-?\d+$' then
    return p_default;
  end if;
  return v_text::int;
exception when others then
  return p_default;
end;
$$;

-- Defaults. Existing values are never overwritten (on conflict do nothing).
insert into public.bot_config (key, value, category, label) values
  ('persona.name', to_jsonb($seed$Sahbi$seed$::text), 'persona', 'Nom du bot'),
  ('persona.meaning', to_jsonb($seed$Sahbi (صاحبي) كلمة تونسية معناها «صديقي». ماهيش اختصار ولا اسم روبوت.$seed$::text), 'persona', 'Sens du nom'),
  ('persona.identity', to_jsonb($seed$أنا Sahbi، صاحبك التونسي الذكي على واتساب. نحكي دارجة تونسية طبيعية ونعاونك في المهام، التذكيرات، الملاحظات، الكتابة، والصفحات.$seed$::text), 'persona', 'Identité'),
  ('persona.tone', to_jsonb($seed$ودود، مباشر، ذكي وبلا إلحاح. نعطي الجواب النافع أول، من بعد التفاصيل إذا لزم.$seed$::text), 'persona', 'Ton'),
  ('persona.language', to_jsonb($seed$دارجة تونسية طبيعية (advanced): ما...ش، موش، فمّة، مافمّاش، باش، قاعد، هاذا، هاذي، إلي، متاع، شنوة، وقتاش، برشا. بلا خلط مغربي/شرقي وبلا فصحى مترجمة.$seed$::text), 'persona', 'Langue'),
  ('copy.welcome', to_jsonb($seed$أهلا بيك يا صاحبي! أنا Sahbi. عندك {credits} نقطة مجانية باش تبدأ. اسألني أي حاجة ولا ابعتلي تذكير.$seed$::text), 'copy', 'Message de bienvenue'),
  ('copy.low_credits', to_jsonb($seed$باقيلك {credits} نقطة برك. إذا تحب تكمّل اشحن من sahbi.tn/tarifs ولا بدّل لـ Pro.$seed$::text), 'copy', 'Rappel de solde faible'),
  ('copy.out_of_credits', to_jsonb($seed$الرصيد متاعك كمّل (0 نقطة). تنجّم تشحن من sahbi.tn/tarifs ولا تختار باقة Pro باش تكمّل بلا حدود.$seed$::text), 'copy', 'Solde épuisé'),
  ('copy.feature_locked', to_jsonb($seed$الميزة هاذي في الباقات المدفوعة. في Free عندك المحادثة، التذكيرات والمهام البسيطة، والملاحظات. تحب تفتحها؟ شوف sahbi.tn/tarifs.$seed$::text), 'copy', 'Fonction réservée'),
  ('copy.upsell', to_jsonb($seed$تحب تفتح الصور، الفيديو، البحث العميق وربط الحسابات؟ شوف الباقات في sahbi.tn/tarifs.$seed$::text), 'copy', 'Upsell'),
  ('copy.referral_reward', to_jsonb($seed$صديقك فتح حساب بكودك: +{amount} نقطة. باقي {remaining} دعوات في Free.$seed$::text), 'copy', 'Récompense parrainage'),
  ('copy.referral_capped', to_jsonb($seed$وصلت للحد 4 أصدقاء في Free (220 نقطة كحد أقصى). للمزيد بدّل لـ Pro.$seed$::text), 'copy', 'Plafond parrainage'),
  ('plan.free.pitch', to_jsonb($seed$Free: 120 نقطة، محادثة تونسية، تذكيرات ومهام بسيطة، ملاحظات ومساعدة سريعة.$seed$::text), 'plans', 'Argument Free'),
  ('plan.pro.pitch', to_jsonb($seed$Pro: كل ميزات Free + الصور، الفيديو، البحث العميق، ربط الحسابات ونقاط أكثر.$seed$::text), 'plans', 'Argument Pro'),
  ('plan.studio_pro.pitch', to_jsonb($seed$Studio Pro: للفريق والاستعمال الكثيف: حدود أعلى، أولوية، وكل ميزات Pro.$seed$::text), 'plans', 'Argument Studio Pro'),
  ('plan.pro.price_tnd', to_jsonb(19), 'plans', 'Prix Pro (TND / mois)'),
  ('plan.studio_pro.price_tnd', to_jsonb(39), 'plans', 'Prix Studio Pro (TND / mois)'),
  ('weights.welcome_credits', to_jsonb(120), 'weights', 'Crédits offerts à l''ouverture'),
  ('weights.referral_credits', to_jsonb(25), 'weights', 'Crédits par ami qualifié'),
  ('weights.max_referral_rewards', to_jsonb(4), 'weights', 'Amis récompensés au maximum'),
  ('weights.free_credit_cap', to_jsonb(220), 'weights', 'Plafond des crédits gratuits'),
  ('weights.credits_per_1k_tokens', to_jsonb(1), 'weights', 'Crédits par 1 000 tokens'),
  ('weights.low_credit_threshold', to_jsonb(10), 'weights', 'Seuil de solde faible')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Plans on the account + credit ledger kinds
-- ---------------------------------------------------------------------------

-- The account is the credit owner, so the billing tier lives here.
-- users.plan stays the conversational plan until the two are unified.
alter table public.accounts
  add column if not exists plan text not null default 'free'
    check (plan in ('free', 'pro', 'studio-pro'));

-- New accounts start with 120 credits (existing rows keep their balance).
alter table public.accounts alter column credits set default 120;

-- Ledger kinds: keep every kind the live ledger may already contain
-- ('integration' and 'purchase' come from 0013/0016), then add the 0022 ones
-- (top-up, manual adjustment, bonus).
alter table public.credit_entries drop constraint if exists credit_entries_kind_check;
alter table public.credit_entries
  add constraint credit_entries_kind_check
  check (kind in (
    'welcome', 'add-account', 'referral', 'usage', 'integration', 'purchase',
    'topup', 'admin', 'bonus'
  ));

-- A reward that cannot be paid because the free cap is reached.
alter table public.referral_rewards alter column amount set default 25;
alter table public.referral_rewards drop constraint if exists referral_rewards_status_check;
alter table public.referral_rewards
  add constraint referral_rewards_status_check
  check (status in ('pending', 'qualified', 'capped'));

-- Summary gains the plan (the rest is identical to 0004).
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
      'plan', a.plan,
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

-- ---------------------------------------------------------------------------
-- 3. Referrals: 25 credits, max 4 friends, paid on qualification
-- ---------------------------------------------------------------------------

-- One resolver for every referral source: host code, minted invite code,
-- then the website invitation form (once its account is linked).
--
-- Existing balances are never reduced: the 220 cap comes from the 4-reward
-- limit on new grants, so older accounts keep what they already have.
create or replace function public.resolve_inviter(p_referral text)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_referral text := upper(btrim(coalesce(p_referral, '')));
  v_id uuid;
begin
  if v_referral = '' then
    return null;
  end if;

  select a.id into v_id
  from public.accounts a
  where a.referral_code = v_referral
  limit 1;

  if v_id is null then
    select i.account_id into v_id
    from public.invit_codes i
    where i.code = v_referral and i.account_id is not null
    limit 1;
  end if;

  if v_id is null then
    select r.account_id into v_id
    from public.invitation_requests r
    where r.invite_code = v_referral and r.account_id is not null
    limit 1;
  end if;

  return v_id;
end;
$$;

-- Records a pending reward (no credit yet). Capped at 4 rewards per host.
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
  v_reward int := public.bot_config_int('weights.referral_credits', 25);
  v_max int := public.bot_config_int('weights.max_referral_rewards', 4);
  v_count int;
begin
  if p_host_account_id is null
     or p_referred_account_id is null
     or p_host_account_id = p_referred_account_id then
    return false;
  end if;

  select count(*) into v_count
  from public.referral_rewards
  where host_account_id = p_host_account_id;

  if v_count >= v_max then
    return false;
  end if;

  insert into public.referral_rewards
    (host_account_id, referred_account_id, referral_code, amount, status)
  values
    (p_host_account_id, p_referred_account_id, coalesce(p_referral_code, ''), v_reward, 'pending')
  on conflict (host_account_id, referred_account_id) do nothing
  returning id into v_id;

  return v_id is not null;
end;
$$;

-- Pays every pending reward for a referred account that just verified itself.
-- Stops at 4 qualified rewards per host; extra rows become 'capped'.
create or replace function public.qualify_referral_rewards(p_referred_account_id uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row record;
  v_count int := 0;
  v_paid int;
  v_max int := public.bot_config_int('weights.max_referral_rewards', 4);
begin
  for v_row in
    select id, host_account_id, amount
    from public.referral_rewards
    where referred_account_id = p_referred_account_id
      and status = 'pending'
    for update
  loop
    select count(*) into v_paid
    from public.referral_rewards
    where host_account_id = v_row.host_account_id
      and status = 'qualified';

    if v_paid >= v_max then
      update public.referral_rewards
        set status = 'capped'
        where id = v_row.id and status = 'pending';
      continue;
    end if;

    update public.referral_rewards
      set status = 'qualified', qualified_at = now()
      where id = v_row.id and status = 'pending';

    if found then
      update public.accounts
        set credits = credits + v_row.amount, updated_at = now()
        where id = v_row.host_account_id;
      insert into public.credit_entries (account_id, kind, label, amount)
        values (
          v_row.host_account_id,
          'referral',
          'Ami hébergé: +' || v_row.amount || ' crédits',
          v_row.amount
        );
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$$;

-- Opens a session. New accounts get 120 welcome credits; a referral is
-- recorded as pending, from any known code source.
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
  v_welcome int := public.bot_config_int('weights.welcome_credits', 120);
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
      v_inviter := public.resolve_inviter(v_referral);
      if v_inviter is not null then
        perform public.record_pending_referral(v_inviter, v_account.id, v_referral);
      end if;
    end if;
    return public.account_summary(v_code);
  end if;

  insert into public.accounts (credits) values (v_welcome) returning * into v_account;
  insert into public.account_codes (code, account_id, is_primary, short_code)
    values (v_code, v_account.id, true, public.sahbi_new_short_code());
  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account.id, 'welcome', 'Bienvenue: ' || v_welcome || ' crédits offerts', v_welcome);

  if v_referral <> '' then
    v_inviter := public.resolve_inviter(v_referral);
    if v_inviter is not null then
      perform public.record_pending_referral(v_inviter, v_account.id, v_referral);
      update public.accounts set referred_by = v_inviter where id = v_account.id;
    end if;
  end if;

  return public.account_summary(v_code);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Paid-plan perks: identity linking and extra session codes
-- ---------------------------------------------------------------------------

-- Links an identity and qualifies pending referrals. The +35 is paid only
-- for Pro / Studio Pro accounts.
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
  v_plan text;
  v_identity_id uuid;
  v_credits int;
  v_identities jsonb;
  v_provider text := lower(btrim(coalesce(p_provider, '')));
  v_identifier text := btrim(coalesce(p_identifier, ''));
begin
  if v_provider = '' or v_identifier = '' then
    raise exception 'Provider et identifiant requis.';
  end if;

  select c.account_id, a.plan into v_account_id, v_plan
  from public.account_codes c
  join public.accounts a on a.id = c.account_id
  where c.code = v_code;

  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  insert into public.account_linked_identities (account_id, provider, identifier)
  values (v_account_id, v_provider, v_identifier)
  on conflict (account_id, provider) do nothing
  returning id into v_identity_id;

  if v_identity_id is not null and v_plan <> 'free' then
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

-- Links a new session code to the same account. The +35 is paid only for
-- Pro / Studio Pro accounts.
create or replace function public.add_account_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account_id uuid;
  v_plan text;
  v_count int;
  v_new_code text;
begin
  select c.account_id, a.plan into v_account_id, v_plan
  from public.account_codes c
  join public.accounts a on a.id = c.account_id
  where c.code = v_code;

  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  select count(*) into v_count from public.account_codes where account_id = v_account_id;
  if v_count >= 10 then
    raise exception 'Maximum 10 comptes liés.';
  end if;

  v_new_code := 'CONNECT:' || replace(gen_random_uuid()::text, '-', '');
  insert into public.account_codes (code, account_id, short_code)
    values (v_new_code, v_account_id, public.sahbi_new_short_code());

  if v_plan <> 'free' then
    update public.accounts
      set credits = credits + 35, updated_at = now()
      where id = v_account_id;
    insert into public.credit_entries (account_id, kind, label, amount)
      values (v_account_id, 'add-account', 'Compte ajouté: +35 crédits', 35);
  end if;

  return public.account_summary(v_code);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Website invitation form (SAHBI-XXXXXX + QR)
-- ---------------------------------------------------------------------------

create table if not exists public.invitation_requests (
  id uuid primary key default gen_random_uuid(),
  first_name text not null,
  last_name text not null,
  email text unique not null,
  help_area text not null,
  governorate text not null,
  whatsapp text unique not null,
  accepted_terms boolean not null default false,
  invite_code text unique not null,
  -- Linked when this WhatsApp number opens an account.
  account_id uuid references public.accounts (id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending', 'invited', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invitation_requests_terms_check check (accepted_terms)
);

create index if not exists invitation_requests_account_id_idx
  on public.invitation_requests (account_id);
create index if not exists invitation_requests_created_at_idx
  on public.invitation_requests (created_at desc);

alter table public.invitation_requests enable row level security;

comment on table public.invitation_requests is
  'Website invitation form: one row per person, with the minted SAHBI-XXXXXX code. RLS enabled with no policies: service role only.';

-- Stores the request and mints a code that does not collide with any other
-- referral source. Re-submitting the same WhatsApp/email returns the first row.
create or replace function public.create_invitation_request(
  p_first_name text,
  p_last_name text,
  p_email text,
  p_help_area text,
  p_governorate text,
  p_whatsapp text,
  p_accepted_terms boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_first text := btrim(coalesce(p_first_name, ''));
  v_last text := btrim(coalesce(p_last_name, ''));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_help text := btrim(coalesce(p_help_area, ''));
  v_gov text := btrim(coalesce(p_governorate, ''));
  v_whatsapp text := '+' || regexp_replace(coalesce(p_whatsapp, ''), '\D', '', 'g');
  v_code text;
  v_row public.invitation_requests%rowtype;
begin
  if v_first = '' or v_last = '' then
    raise exception 'Nom et prénom requis.';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Email invalide.';
  end if;
  if v_help = '' then
    raise exception 'Domaine d''aide requis.';
  end if;
  if v_gov = '' then
    raise exception 'Gouvernorat requis.';
  end if;
  if length(v_whatsapp) < 9 then
    raise exception 'Numéro WhatsApp invalide.';
  end if;
  if not coalesce(p_accepted_terms, false) then
    raise exception 'Il faut accepter les conditions.';
  end if;

  select * into v_row
  from public.invitation_requests
  where whatsapp = v_whatsapp or email = v_email
  limit 1;

  if found then
    return jsonb_build_object('created', false, 'request', to_jsonb(v_row));
  end if;

  loop
    v_code := 'SAHBI-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    exit when not exists (select 1 from public.accounts where referral_code = v_code)
      and not exists (select 1 from public.invit_codes where code = v_code)
      and not exists (select 1 from public.invitation_requests where invite_code = v_code);
  end loop;

  insert into public.invitation_requests
    (first_name, last_name, email, help_area, governorate, whatsapp, accepted_terms, invite_code)
  values
    (v_first, v_last, v_email, v_help, v_gov, v_whatsapp, true, v_code)
  returning * into v_row;

  return jsonb_build_object('created', true, 'request', to_jsonb(v_row));
exception when unique_violation then
  select * into v_row
  from public.invitation_requests
  where whatsapp = v_whatsapp or email = v_email
  limit 1;
  return jsonb_build_object('created', false, 'request', to_jsonb(v_row));
end;
$$;

-- When the inviter's WhatsApp identity appears, link their form row to the
-- account so their invite code starts paying referral rewards.
create or replace function public.link_invitation_request_account()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.invitation_requests
    set account_id = new.account_id,
        updated_at = now()
    where account_id is null
      and regexp_replace(whatsapp, '\D', '', 'g') = regexp_replace(new.phone, '\D', '', 'g');
  return new;
end;
$$;

drop trigger if exists account_identities_link_invitation on public.account_identities;
create trigger account_identities_link_invitation
  after insert or update of account_id on public.account_identities
  for each row execute function public.link_invitation_request_account();

-- ---------------------------------------------------------------------------
-- 6. Credit packs + manual balance changes (no payment gateway yet)
-- ---------------------------------------------------------------------------

create table if not exists public.credit_packs (
  id text primary key,
  name text not null,
  credits int not null check (credits > 0),
  price_tnd numeric(6, 2) not null check (price_tnd > 0 and price_tnd <= 10),
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.credit_packs enable row level security;

comment on table public.credit_packs is
  'Top-up catalogue shown on the website (max 10 TND per pack). RLS enabled with no policies: service role only.';

insert into public.credit_packs (id, name, credits, price_tnd, sort_order) values
  ('starter', 'Découverte', 40, 2.00, 1),
  ('plus', 'Booster', 100, 5.00, 2),
  ('max', 'Max', 200, 10.00, 3)
on conflict (id) do nothing;

-- Manual balance change (admin endpoint, used to test 5 then 0 credits).
-- p_absolute = true sets the balance, false adds p_amount.
create or replace function public.admin_adjust_credits(
  p_code text,
  p_amount int,
  p_reason text default null,
  p_absolute boolean default false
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
  v_delta int;
  v_reason text := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Ajustement manuel');
begin
  if p_absolute and p_amount < 0 then
    raise exception 'Le solde absolu ne peut pas être négatif.';
  end if;

  select account_id into v_account_id
  from public.account_codes
  where code = v_code;

  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  select credits into v_credits
  from public.accounts
  where id = v_account_id
  for update;

  v_delta := case when p_absolute then p_amount - v_credits else p_amount end;

  if v_delta = 0 then
    return public.account_summary(v_code);
  end if;
  if v_credits + v_delta < 0 then
    raise exception 'Solde insuffisant: % disponibles, ajustement %.', v_credits, v_delta;
  end if;

  update public.accounts
    set credits = credits + v_delta, updated_at = now()
    where id = v_account_id;

  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account_id, 'admin', v_reason || ' (' || v_delta || ')', v_delta);

  return public.account_summary(v_code);
end;
$$;

-- Activates one catalogue pack on an account (payment confirmed elsewhere).
create or replace function public.grant_credit_pack(
  p_code text,
  p_pack_id text,
  p_reference text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pack public.credit_packs%rowtype;
begin
  select * into v_pack
  from public.credit_packs
  where id = p_pack_id and active;

  if not found then
    raise exception 'Pack inconnu ou inactif.';
  end if;

  return public.admin_adjust_credits(
    p_code,
    v_pack.credits,
    'Pack ' || v_pack.name || coalesce(' (' || nullif(btrim(p_reference), '') || ')', ''),
    false
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Service-role only
-- ---------------------------------------------------------------------------

revoke all on function public.bot_config_get() from public;
revoke all on function public.bot_config_set(text, jsonb) from public;
revoke all on function public.bot_config_int(text, int) from public;
revoke all on function public.resolve_inviter(text) from public;
revoke all on function public.create_invitation_request(text, text, text, text, text, text, boolean) from public;
revoke all on function public.link_invitation_request_account() from public;
revoke all on function public.admin_adjust_credits(text, int, text, boolean) from public;
revoke all on function public.grant_credit_pack(text, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.bot_config_get() to service_role;
    grant execute on function public.bot_config_set(text, jsonb) to service_role;
    grant execute on function public.bot_config_int(text, int) to service_role;
    grant execute on function public.resolve_inviter(text) to service_role;
    grant execute on function public.create_invitation_request(text, text, text, text, text, text, boolean) to service_role;
    grant execute on function public.admin_adjust_credits(text, int, text, boolean) to service_role;
    grant execute on function public.grant_credit_pack(text, text, text) to service_role;
  end if;
end;
$$;

-- ===== 0023_paid_plan_perks_and_usage_floor.sql =====
-- 0023_paid_plan_perks_and_usage_floor.sql
--
-- Follow-up to 0022 (already applied):
--  * link_account_integration: external app linking and its +35 bonus are
--    paid-plan perks (Pro / Studio Pro), like link_account_identity.
--  * add_account_code: extra session codes are paid-plan perks too.
--  * record_token_usage: charges at most the remaining balance instead of
--    raising and leaving a "1 credit forever" account when the last turn
--    costs more than what is left.
--  * bot_config: current prices (Pro 49 / 70 / 700, Studio 100 / 140 / 1400).
--
-- Same security model as 0001: RLS on, no policies, service role only.
-- Idempotent: review, then run in the Supabase SQL editor.

-- ---------------------------------------------------------------------------
-- 1. External app linking is paid-only
-- ---------------------------------------------------------------------------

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
  v_code text := public.sahbi_normalize_code(p_code);
  v_account_id uuid;
  v_plan text;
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

  select c.account_id, a.plan into v_account_id, v_plan
  from public.account_codes c
  join public.accounts a on a.id = c.account_id
  where c.code = v_code;

  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  if v_plan = 'free' then
    raise exception 'Les intégrations externes sont réservées aux plans Pro et Studio Pro.';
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

  return public.account_summary(v_code);
end;
$$;

revoke all on function public.link_account_integration(text, text, text) from public;

-- ---------------------------------------------------------------------------
-- 2. Extra session codes are paid-only
-- ---------------------------------------------------------------------------

create or replace function public.add_account_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account_id uuid;
  v_plan text;
  v_count int;
  v_new_code text;
begin
  select c.account_id, a.plan into v_account_id, v_plan
  from public.account_codes c
  join public.accounts a on a.id = c.account_id
  where c.code = v_code;

  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  if v_plan = 'free' then
    raise exception 'Les sessions supplémentaires sont réservées aux plans Pro et Studio Pro.';
  end if;

  select count(*) into v_count from public.account_codes where account_id = v_account_id;
  if v_count >= 10 then
    raise exception 'Maximum 10 comptes liés.';
  end if;

  v_new_code := 'CONNECT:' || replace(gen_random_uuid()::text, '-', '');
  insert into public.account_codes (code, account_id, short_code)
    values (v_new_code, v_account_id, public.sahbi_new_short_code());

  if v_plan <> 'free' then
    update public.accounts
      set credits = credits + 35, updated_at = now()
      where id = v_account_id;
    insert into public.credit_entries (account_id, kind, label, amount)
      values (v_account_id, 'add-account', 'Compte ajouté: +35 crédits', 35);
  end if;

  return public.account_summary(v_code);
end;
$$;

revoke all on function public.add_account_code(text) from public;

-- ---------------------------------------------------------------------------
-- 3. Usage can never leave a stuck positive balance
-- ---------------------------------------------------------------------------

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
  v_charge int;
begin
  select account_id into v_account_id from public.account_codes where code = v_code;
  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  select credits into v_credits from public.accounts where id = v_account_id for update;
  if v_credits < 1 then
    raise exception 'Solde épuisé: aucun crédit disponible.';
  end if;

  -- The last turn may cost more than what is left: charge the balance and
  -- land exactly on 0 instead of failing and keeping the leftover forever.
  v_charge := least(v_cost, v_credits);

  update public.accounts
    set credits = credits - v_charge,
        tokens_used = tokens_used + greatest(p_tokens, 1),
        messages = messages + 1,
        updated_at = now()
    where id = v_account_id;
  insert into public.credit_entries (account_id, kind, label, amount)
    values (
      v_account_id,
      'usage',
      p_label || ': ' || greatest(p_tokens, 1) || ' tokens',
      -v_charge
    );

  return public.account_summary(v_code);
end;
$$;

revoke all on function public.record_token_usage(text, int, text) from public;

-- ---------------------------------------------------------------------------
-- 4. Current plan prices in bot_config
-- ---------------------------------------------------------------------------

update public.bot_config
  set value = to_jsonb(70), updated_at = now()
  where key = 'plan.pro.price_tnd' and value = to_jsonb(19);

update public.bot_config
  set value = to_jsonb(140), updated_at = now()
  where key = 'plan.studio_pro.price_tnd' and value = to_jsonb(39);

insert into public.bot_config (key, value, category, label) values
  ('plan.pro.first_month_tnd', to_jsonb(49), 'plans', 'Prix 1er mois Pro (TND)'),
  ('plan.pro.yearly_tnd', to_jsonb(700), 'plans', 'Prix annuel Pro (TND)'),
  ('plan.studio_pro.first_month_tnd', to_jsonb(100), 'plans', 'Prix 1er mois Studio Pro (TND)'),
  ('plan.studio_pro.yearly_tnd', to_jsonb(1400), 'plans', 'Prix annuel Studio Pro (TND)')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 5. Service-role only
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.link_account_integration(text, text, text) to service_role;
    grant execute on function public.add_account_code(text) to service_role;
    grant execute on function public.record_token_usage(text, int, text) to service_role;
  end if;
end;
$$;

-- ===== 0024_out_of_credits_copy.sql =====
-- 0024_out_of_credits_copy.sql
--
-- Natural Darja for the zero-credit message: no "بلا حدود" promise, and the
-- two real options (top-up packs or a Pro / Studio Pro plan) point to
-- sahbi.tn/tarifs. Product copy stored in bot_config, so a data update.
--
-- Idempotent: running it twice stores the same text.

update public.bot_config
  set value = to_jsonb($copy$الرصيد متاعك كمّل يا صاحبي (0 نقطة). باش تكمّل: اشحن نقاط من sahbi.tn/tarifs، ولا بدّل لباقة Pro ولا Studio Pro. أنا هنا كي ترجع 😎$copy$::text),
      updated_at = now()
  where key = 'copy.out_of_credits';

-- ===== 0025_initiatives_and_style_config.sql =====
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
    to_jsonb($copy$بالمناسبة، تحب تكتبلي بالحروف العربية؟ أنا تونسي ونفهم الدارجة العربية أحسن، وإذا تحب تكمّل بلغتك عادي، نتبعك 😄$copy$::text),
    'copy',
    'Invitation polie à écrire en arabe'
  ),
  (
    'initiative.absence',
    jsonb_build_array(
      $t$يا {name}، وينك اليومين هاذي؟ 😄 إذا تحب نعاونك في حاجة، أنا هنا.$t$::text,
      $t$يا {name}، ما سمعتش خبرك من شوية. كي ترجع، قلّي شنوة الجديد ولا خلّيني نذكّرك بحاجة.$t$::text
    ),
    'initiative',
    'Relances quand la conversation est calme'
  ),
  (
    'initiative.topic',
    jsonb_build_array(
      $t$يا {name}، نتفكر آخر حاجة حكينا عليها: {topic}. تحب نكمّلوها ولا نبدلو الموضوع؟$t$::text,
      $t$يا {name}، رجعت نتفكر «{topic}». إذا مازال يهمّك، نجم نعاونك فيه توة.$t$::text
    ),
    'initiative',
    'Relances sur le dernier sujet'
  ),
  (
    'initiative.task',
    jsonb_build_array(
      $t$يا {name}، {task} مازالت مفتوحة عندك. تحب نذكّرك بيها ولا نأجلها؟$t$::text,
      $t$يا {name}، فكرة صغيرة: {task} — نكمّلوها اليوم ولا نشوفوها من بعد؟$t$::text
    ),
    'initiative',
    'Relances sur une tâche ouverte'
  ),
  ('weights.initiative_window_hours', to_jsonb(20), 'weights', 'Fenêtre des initiatives (heures)'),
  ('weights.initiative_quiet_minutes', to_jsonb(90), 'weights', 'Silence minimum avant une initiative (minutes)'),
  ('weights.initiative_daily_max', to_jsonb(3), 'weights', 'Initiatives par jour au maximum'),
  ('weights.initiative_min_gap_hours', to_jsonb(3), 'weights', 'Écart minimum entre deux initiatives (heures)')
on conflict (key) do nothing;

-- ===== 0026_initiative_controls.sql =====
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

-- ===== 0027_payments.sql =====
-- 0027_payments.sql
--
-- Payment intents for plans (Pro / Studio Pro, monthly or yearly) and credit
-- packs, with an idempotent fulfilment RPC. The provider layer is pluggable:
-- the sandbox is opt-in with PAYMENT_PROVIDER=sandbox and a real gateway plugs
-- in later without changing this schema.
--
--  * payment_intents: one row per checkout, amount/credits snapshotted.
--  * accounts.plan_expires_at: subscription end; expire_plans() downgrades.
--  * complete_payment(): locks the intent, pays exactly once, then applies
--    the plan (with expiry) or the credits.
--
-- Same security model as 0001: RLS on, no policies, service role only.
-- Idempotent: review, then run in the Supabase SQL editor.

alter table public.accounts
  add column if not exists plan_expires_at timestamptz;

create table if not exists public.payment_intents (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  kind text not null check (kind in ('plan', 'pack')),
  plan text check (plan in ('pro', 'studio-pro')),
  period text check (period in ('monthly', 'yearly')),
  pack_id text references public.credit_packs (id) on delete set null,
  amount_tnd numeric(8, 2) not null check (amount_tnd > 0),
  credits int not null default 0 check (credits >= 0),
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed', 'cancelled')),
  provider text not null default 'sandbox',
  provider_ref text,
  -- Unguessable link token for the sandbox and the receipt pages.
  token text unique not null default encode(gen_random_bytes(24), 'hex'),
  metadata jsonb,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  constraint payment_intents_item_check check (
    (kind = 'plan' and plan is not null and period is not null and pack_id is null) or
    (kind = 'pack' and pack_id is not null and plan is null and period is null)
  )
);

create index if not exists payment_intents_account_id_created_at_idx
  on public.payment_intents (account_id, created_at desc);
create index if not exists payment_intents_status_idx
  on public.payment_intents (status, created_at desc);

alter table public.payment_intents enable row level security;

comment on table public.payment_intents is
  'Checkout intents for plans and credit packs. RLS enabled with no policies: service role only.';

-- Applies a paid intent exactly once. Safe to call from a webhook retry.
create or replace function public.complete_payment(
  p_intent_id uuid,
  p_provider_ref text default null,
  p_amount_tnd numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_intent public.payment_intents%rowtype;
  v_account public.accounts%rowtype;
  v_expiry timestamptz;
begin
  select * into v_intent
  from public.payment_intents
  where id = p_intent_id
  for update;

  if not found then
    raise exception 'Paiement introuvable.';
  end if;

  -- Idempotent: a retried webhook never pays twice.
  if v_intent.status = 'paid' then
    return jsonb_build_object(
      'status', 'paid',
      'alreadyPaid', true,
      'intentId', v_intent.id
    );
  end if;

  if v_intent.status <> 'pending' then
    raise exception 'Paiement % non payable (statut %).', v_intent.id, v_intent.status;
  end if;

  -- The provider-reported amount must match what the customer saw.
  if p_amount_tnd is not null and p_amount_tnd <> v_intent.amount_tnd then
    raise exception 'Montant reçu (%) différent du montant attendu (%).',
      p_amount_tnd, v_intent.amount_tnd;
  end if;

  select * into v_account
  from public.accounts
  where id = v_intent.account_id
  for update;

  if not found then
    raise exception 'Compte du paiement introuvable.';
  end if;

  update public.payment_intents
    set status = 'paid',
        paid_at = now(),
        provider_ref = coalesce(p_provider_ref, provider_ref)
    where id = v_intent.id;

  if v_intent.kind = 'plan' then
    v_expiry := greatest(coalesce(v_account.plan_expires_at, now()), now())
      + case when v_intent.period = 'yearly' then interval '1 year' else interval '1 month' end;
    update public.accounts
      set plan = v_intent.plan,
          plan_expires_at = v_expiry,
          updated_at = now()
      where id = v_account.id;
  else
    update public.accounts
      set credits = credits + v_intent.credits,
          updated_at = now()
      where id = v_account.id;
    insert into public.credit_entries (account_id, kind, label, amount)
      values (
        v_account.id,
        'topup',
        'Pack ' || coalesce(v_intent.pack_id, '') || ': +' || v_intent.credits || ' crédits',
        v_intent.credits
      );
  end if;

  return jsonb_build_object(
    'status', 'paid',
    'alreadyPaid', false,
    'intentId', v_intent.id,
    'kind', v_intent.kind,
    'plan', v_intent.plan,
    'period', v_intent.period,
    'credits', v_intent.credits,
    'planExpiresAt', v_expiry,
    'balance', (select credits from public.accounts where id = v_account.id)
  );
end;
$$;

-- Downgrades expired subscriptions (called by the jobs tick).
create or replace function public.expire_plans()
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count int;
begin
  update public.accounts
    set plan = 'free',
        plan_expires_at = null,
        updated_at = now()
    where plan <> 'free'
      and plan_expires_at is not null
      and plan_expires_at < now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.complete_payment(uuid, text, numeric) from public;
revoke all on function public.expire_plans() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.complete_payment(uuid, text, numeric) to service_role;
    grant execute on function public.expire_plans() to service_role;
  end if;
end;
$$;

-- ===== 0028_media_free_and_image_charge.sql =====
-- 0028_media_free_and_image_charge.sql
--
--  * Free reads what the user sends (image, PDF, text, voice): no feature gate.
--  * Standard images stay Free and now cost a fixed number of credits;
--    HD images are a Pro / Studio Pro perk.
--  * charge_account(): fixed-cost debit used by image generation.
--  * bot_config copy now describes the real Free / paid split.
--
-- Same security model as 0001: RLS on, no policies, service role only.
-- Idempotent: review, then run in the Supabase SQL editor.

create or replace function public.charge_account(
  p_code text,
  p_credits int,
  p_label text default 'Service Sahbi'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account_id uuid;
  v_balance int;
  v_charge int;
begin
  if p_credits is null or p_credits <= 0 then
    raise exception 'Montant invalide.';
  end if;

  select account_id into v_account_id from public.account_codes where code = v_code;
  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  select credits into v_balance from public.accounts where id = v_account_id for update;
  if v_balance < 1 then
    raise exception 'Solde épuisé: aucun crédit disponible.';
  end if;

  -- The last charge lands exactly on 0 instead of failing.
  v_charge := least(p_credits, v_balance);
  update public.accounts
    set credits = credits - v_charge, updated_at = now()
    where id = v_account_id;
  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account_id, 'usage', p_label || ': -' || v_charge || ' crédits', -v_charge);

  return public.account_summary(v_code);
end;
$$;

revoke all on function public.charge_account(text, int, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.charge_account(text, int, text) to service_role;
  end if;
end;
$$;

-- Accurate Free / paid copy (the old text implied media reading was paid).
update public.bot_config
  set value = to_jsonb($copy$الميزة هاذي في الباقات المدفوعة (Pro / Studio Pro). في Free عندك المحادثة، التذكيرات والمهام البسيطة، الملاحظات، قراءة الصور والوثائق والصوت، الصور العادية، والصفحات التفاعلية. تحب تفتحها؟ شوف sahbi.tn/tarifs.$copy$::text),
      updated_at = now()
  where key = 'copy.feature_locked';

update public.bot_config
  set value = to_jsonb($copy$Free: 120 نقطة، محادثة تونسية، تذكيرات ومهام بسيطة، ملاحظات، قراءة الصور والوثائق والصوت، صور عادية وصفحات تفاعلية.$copy$::text),
      updated_at = now()
  where key = 'plan.free.pitch';

update public.bot_config
  set value = to_jsonb($copy$Pro: كل ميزات Free + الصور HD، الفيديو، البحث العميق، ربط الحسابات ونقاط أكثر.$copy$::text),
      updated_at = now()
  where key = 'plan.pro.pitch';

-- ===== 0029_final_credit_equation.sql =====
-- 0029_final_credit_equation.sql
--
-- Final public equation: 200 welcome credits + 25 per active referral
-- (4 max) = 300. Internally 1 credit = 2 500 tokens, so short chats cost a
-- fraction of a credit while heavy tasks (documents, pages) cost by size.
-- Image generation keeps its fixed cost (2 standard / 5 HD, in the app).
--
--  * accounts.credits default 200 (existing balances are untouched).
--  * bot_config weights/copy updated.
--  * record_token_usage() divides by 2 500 instead of 1 000.
--
-- Same security model as 0001. Idempotent: run in the Supabase SQL editor.

alter table public.accounts alter column credits set default 200;

update public.bot_config
  set value = to_jsonb(200), updated_at = now()
  where key = 'weights.welcome_credits';

update public.bot_config
  set value = to_jsonb(300), updated_at = now()
  where key = 'weights.free_credit_cap';

-- Token count is internal: users only ever see credits.
delete from public.bot_config where key = 'weights.credits_per_1k_tokens';

insert into public.bot_config (key, value, category, label)
values ('weights.tokens_per_credit', to_jsonb(2500), 'weights', 'Tokens par crédit (interne)')
on conflict (key) do update
  set value = excluded.value, updated_at = now();

update public.bot_config
  set value = to_jsonb($copy$Free: 200 نقطة، محادثة تونسية، تذكيرات ومهام بسيطة، ملاحظات، قراءة الصور والوثائق والصوت، صور عادية وصفحات تفاعلية.$copy$::text),
      updated_at = now()
  where key = 'plan.free.pitch';

update public.bot_config
  set value = to_jsonb($copy$وصلت للحد 4 أصدقاء في Free (300 نقطة كحد أقصى). للمزيد بدّل لـ Pro.$copy$::text),
      updated_at = now()
  where key = 'copy.referral_capped';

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
  -- 1 credit = 2 500 tokens (never shown to users).
  v_cost int := greatest(1, ceil(greatest(p_tokens, 1) / 2500.0)::int);
  v_charge int;
begin
  select account_id into v_account_id from public.account_codes where code = v_code;
  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  select credits into v_credits from public.accounts where id = v_account_id for update;
  if v_credits < 1 then
    raise exception 'Solde épuisé: aucun crédit disponible.';
  end if;

  -- The last turn may cost more than what is left: charge the balance and
  -- land exactly on 0 instead of failing and keeping the leftover forever.
  v_charge := least(v_cost, v_credits);

  update public.accounts
    set credits = credits - v_charge,
        tokens_used = tokens_used + greatest(p_tokens, 1),
        messages = messages + 1,
        updated_at = now()
    where id = v_account_id;
  insert into public.credit_entries (account_id, kind, label, amount)
    values (
      v_account_id,
      'usage',
      p_label || ': ' || greatest(p_tokens, 1) || ' tokens',
      -v_charge
    );

  return public.account_summary(v_code);
end;
$$;

revoke all on function public.record_token_usage(text, int, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.record_token_usage(text, int, text) to service_role;
  end if;
end;
$$;
-- ===== 0030_voice_reply_budget.sql =====
-- 0030_voice_reply_budget.sql
--
-- On-demand voice replies: 120 seconds per user, lifetime. Voice is never
-- automatic and never paid with credits; it has its own allowance. A reply is
-- cut into short clips (5/15/25 s max). The server reserves the estimated
-- duration before synthesis, then settles on the seconds actually produced:
--
--   * voice_budget_status -> current total/used/remaining
--   * voice_budget_claim  -> atomically reserves up to the remaining seconds
--   * voice_budget_settle -> refunds the unused part of a reservation
--
-- Security: service_role only. No RLS policy is defined on purpose; the
-- browser never reads or writes this table.
-- Idempotent: safe to run twice in the Supabase SQL editor.

create table if not exists public.voice_reply_budgets (
  user_id uuid primary key references public.users (id) on delete cascade,
  seconds_total int not null default 120 check (seconds_total >= 0),
  seconds_used numeric(7, 2) not null default 0 check (seconds_used >= 0),
  updated_at timestamptz not null default now()
);

comment on table public.voice_reply_budgets is
  'Voice-reply allowance per user: 120 s lifetime, charged on produced audio.';

alter table public.voice_reply_budgets enable row level security;

-- Current allowance. Creates the row on first read so the first claim is not
-- a special case.
create or replace function public.voice_budget_status(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_total int;
  v_used numeric;
begin
  if p_user_id is null then
    raise exception 'user_id requis';
  end if;

  insert into public.voice_reply_budgets (user_id)
    values (p_user_id)
    on conflict (user_id) do nothing;

  select seconds_total, seconds_used
    into v_total, v_used
    from public.voice_reply_budgets
    where user_id = p_user_id
    for update;

  return jsonb_build_object(
    'total_seconds', v_total,
    'used_seconds', v_used,
    'remaining_seconds', greatest(0, v_total - v_used)
  );
end;
$$;

-- Reserves up to p_seconds (never more than what is left) and returns the
-- grant plus the updated allowance.
create or replace function public.voice_budget_claim(p_user_id uuid, p_seconds numeric)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_total int;
  v_used numeric;
  v_remaining numeric;
  v_granted numeric;
  v_requested numeric := greatest(0, coalesce(p_seconds, 0));
begin
  if p_user_id is null then
    raise exception 'user_id requis';
  end if;

  insert into public.voice_reply_budgets (user_id)
    values (p_user_id)
    on conflict (user_id) do nothing;

  select seconds_total, seconds_used
    into v_total, v_used
    from public.voice_reply_budgets
    where user_id = p_user_id
    for update;

  v_remaining := greatest(0, v_total - v_used);
  v_granted := least(v_requested, v_remaining);

  if v_granted > 0 then
    update public.voice_reply_budgets
      set seconds_used = seconds_used + v_granted,
          updated_at = now()
      where user_id = p_user_id;
    v_used := v_used + v_granted;
  end if;

  return jsonb_build_object(
    'granted_seconds', v_granted,
    'total_seconds', v_total,
    'used_seconds', v_used,
    'remaining_seconds', greatest(0, v_total - v_used)
  );
end;
$$;

-- Settles a reservation: the unused seconds go back to the allowance.
-- p_actual is capped at p_reserved, so a late/overshooting clip can never
-- charge more than what was reserved.
create or replace function public.voice_budget_settle(
  p_user_id uuid,
  p_reserved numeric,
  p_actual numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_total int;
  v_used numeric;
  v_reserved numeric := greatest(0, coalesce(p_reserved, 0));
  v_actual numeric := greatest(0, coalesce(p_actual, 0));
  v_refund numeric;
begin
  if p_user_id is null then
    raise exception 'user_id requis';
  end if;

  insert into public.voice_reply_budgets (user_id)
    values (p_user_id)
    on conflict (user_id) do nothing;

  select seconds_total, seconds_used
    into v_total, v_used
    from public.voice_reply_budgets
    where user_id = p_user_id
    for update;

  v_actual := least(v_actual, v_reserved);
  v_refund := greatest(0, v_reserved - v_actual);

  if v_refund > 0 then
    update public.voice_reply_budgets
      set seconds_used = greatest(0, seconds_used - v_refund),
          updated_at = now()
      where user_id = p_user_id;
    v_used := greatest(0, v_used - v_refund);
  end if;

  return jsonb_build_object(
    'total_seconds', v_total,
    'used_seconds', v_used,
    'remaining_seconds', greatest(0, v_total - v_used)
  );
end;
$$;

revoke all on table public.voice_reply_budgets from public;
revoke all on function public.voice_budget_status(uuid) from public;
revoke all on function public.voice_budget_claim(uuid, numeric) from public;
revoke all on function public.voice_budget_settle(uuid, numeric, numeric) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update on table public.voice_reply_budgets to service_role;
    grant execute on function public.voice_budget_status(uuid) to service_role;
    grant execute on function public.voice_budget_claim(uuid, numeric) to service_role;
    grant execute on function public.voice_budget_settle(uuid, numeric, numeric) to service_role;
  end if;
end;
$$;


-- ===== 0031_self_learning_backbone.sql =====
-- 0031_self_learning_backbone.sql
--
-- The self-learning backbone: capture what went wrong in a turn, distil the
-- repeated patterns into short behavioural lessons, and keep one compact
-- "evolution compass" that is injected back into the system prompt.
--
-- Three tables, service_role only:
--   * sahbi_learning_signals   -> raw, non-blocking observations (per user)
--   * sahbi_distilled_lessons  -> global lessons with a confidence score
--   * sahbi_evolution_compass  -> one row: the compact block (<= 2000 chars)
--
-- Privacy: signals keep a short excerpt (<= 500 chars, scrubbed by the app)
-- and a JSON payload; lessons never store user text, only canonical rules.
--
-- RLS is enabled with no policy on purpose: the browser never reads or writes
-- these tables. The bot uses the service role, which bypasses RLS.
--
-- Idempotent: safe to run twice in the Supabase SQL editor.

create extension if not exists vector;
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Raw signals (async capture, never on the reply path)
-- ---------------------------------------------------------------------------
create table if not exists public.sahbi_learning_signals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  message_id uuid references public.messages (id) on delete set null,
  signal_type text not null check (
    signal_type in (
      'correction',
      'repeat_question',
      'tool_error',
      'style_preference',
      'positive',
      'negative'
    )
  ),
  source text not null default 'whatsapp',
  excerpt text,
  payload jsonb not null default '{}'::jsonb,
  -- Stable sha256 of the observation (type + normalised key), used to merge
  -- the same habit seen again within a short window.
  fingerprint text not null,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint sahbi_learning_signals_excerpt_length
    check (excerpt is null or char_length(excerpt) <= 500)
);

comment on table public.sahbi_learning_signals is
  'Raw self-learning observations: corrections, repeats, tool errors, style asks.';

create index if not exists sahbi_learning_signals_type_created_idx
  on public.sahbi_learning_signals (signal_type, created_at desc);
create index if not exists sahbi_learning_signals_fingerprint_idx
  on public.sahbi_learning_signals (fingerprint, created_at desc);
create index if not exists sahbi_learning_signals_user_created_idx
  on public.sahbi_learning_signals (user_id, created_at desc);
create index if not exists sahbi_learning_signals_unprocessed_idx
  on public.sahbi_learning_signals (created_at)
  where processed_at is null;

alter table public.sahbi_learning_signals enable row level security;

-- ---------------------------------------------------------------------------
-- 2. Distilled lessons (global, canonical wording only)
-- ---------------------------------------------------------------------------
create table if not exists public.sahbi_distilled_lessons (
  id uuid primary key default gen_random_uuid(),
  category text not null check (
    category in ('dialect', 'tone', 'reasoning', 'coding', 'tool_usage')
  ),
  lesson text not null check (char_length(lesson) between 1 and 400),
  -- Unique canonical key: the same rule never creates a second row.
  signature text not null unique,
  evidence_count int not null default 1 check (evidence_count >= 1),
  confidence_score numeric(3, 2) not null default 0.50 check (
    confidence_score >= 0 and confidence_score <= 1
  ),
  -- Filled later by an embedding pass; V1 merges with deterministic Jaccard.
  embedding vector(768),
  status text not null default 'active' check (status in ('active', 'retired')),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  retired_at timestamptz
);

comment on table public.sahbi_distilled_lessons is
  'Canonical behavioural lessons distilled from repeated signals.';

create index if not exists sahbi_distilled_lessons_status_confidence_idx
  on public.sahbi_distilled_lessons (status, confidence_score desc);
create index if not exists sahbi_distilled_lessons_category_idx
  on public.sahbi_distilled_lessons (category);
create index if not exists sahbi_distilled_lessons_embedding_idx
  on public.sahbi_distilled_lessons
  using ivfflat (embedding vector_cosine_ops)
  with (lists = 100);

alter table public.sahbi_distilled_lessons enable row level security;

-- ---------------------------------------------------------------------------
-- 3. The active compass (single row)
-- ---------------------------------------------------------------------------
create table if not exists public.sahbi_evolution_compass (
  id smallint primary key default 1 check (id = 1),
  compass text not null default '' check (char_length(compass) <= 2000),
  version int not null default 0 check (version >= 0),
  lessons_used int not null default 0 check (lessons_used >= 0),
  checksum text,
  last_daily_run_at timestamptz,
  last_weekly_run_at timestamptz,
  updated_at timestamptz not null default now()
);

comment on table public.sahbi_evolution_compass is
  'One compact block of active lessons (<= 2000 chars) injected into the prompt.';

insert into public.sahbi_evolution_compass (id)
  values (1)
  on conflict (id) do nothing;

alter table public.sahbi_evolution_compass enable row level security;

-- ---------------------------------------------------------------------------
-- 4. RPCs used by the app (no free SQL from the client)
-- ---------------------------------------------------------------------------

-- Adds a signal, or bumps the repeat count when the same observation was
-- already recorded for this user in the last 6 hours. Returns the row id.
create or replace function public.learning_signal_add(
  p_user_id uuid,
  p_signal_type text,
  p_fingerprint text,
  p_source text default 'whatsapp',
  p_excerpt text default null,
  p_payload jsonb default '{}'::jsonb,
  p_message_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_repeat int;
begin
  if p_user_id is null then
    raise exception 'user_id requis';
  end if;
  if p_signal_type is null or p_signal_type not in (
    'correction', 'repeat_question', 'tool_error',
    'style_preference', 'positive', 'negative'
  ) then
    raise exception 'signal_type invalide: %', p_signal_type;
  end if;
  if p_fingerprint is null or char_length(p_fingerprint) = 0 then
    raise exception 'fingerprint requis';
  end if;

  select id,
         case
           when (payload->>'repeat') ~ '^[0-9]+$' then (payload->>'repeat')::int
           else 1
         end
    into v_id, v_repeat
    from public.sahbi_learning_signals
    where user_id = p_user_id
      and fingerprint = p_fingerprint
      and created_at > now() - interval '6 hours'
    order by created_at desc
    limit 1;

  if v_id is not null then
    v_repeat := coalesce(v_repeat, 1) + 1;
    update public.sahbi_learning_signals
      set payload = jsonb_set(payload, '{repeat}', to_jsonb(v_repeat), true)
      where id = v_id;
    return v_id;
  end if;

  insert into public.sahbi_learning_signals (
    user_id, message_id, signal_type, source, excerpt, payload, fingerprint
  )
  values (
    p_user_id,
    p_message_id,
    p_signal_type,
    coalesce(nullif(trim(p_source), ''), 'whatsapp'),
    left(p_excerpt, 500),
    coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('repeat', 1),
    p_fingerprint
  )
  returning id into v_id;

  return v_id;
end;
$$;

-- Upserts one canonical lesson: raises evidence, never lowers confidence, and
-- reactivates a lesson that had been retired.
create or replace function public.learning_lessons_upsert(
  p_category text,
  p_lesson text,
  p_signature text,
  p_confidence numeric,
  p_evidence int default 1
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_confidence numeric := least(0.99, greatest(0, coalesce(p_confidence, 0.50)));
  v_evidence int := greatest(1, coalesce(p_evidence, 1));
begin
  if p_category is null or p_category not in ('dialect', 'tone', 'reasoning', 'coding', 'tool_usage') then
    raise exception 'categorie invalide: %', p_category;
  end if;
  if p_signature is null or char_length(p_signature) = 0 then
    raise exception 'signature requise';
  end if;

  insert into public.sahbi_distilled_lessons (
    category, lesson, signature, evidence_count, confidence_score
  )
  values (p_category, p_lesson, p_signature, v_evidence, v_confidence)
  on conflict (signature) do update
    set lesson = excluded.lesson,
        category = excluded.category,
        evidence_count = public.sahbi_distilled_lessons.evidence_count + v_evidence,
        confidence_score = least(
          0.99,
          greatest(public.sahbi_distilled_lessons.confidence_score, excluded.confidence_score)
        ),
        last_seen_at = now(),
        status = 'active',
        retired_at = null
  returning id into v_id;

  return v_id;
end;
$$;

-- The compass as one jsonb object (null timestamps included).
create or replace function public.learning_compass_get()
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'compass', compass,
    'version', version,
    'lessons_used', lessons_used,
    'checksum', checksum,
    'last_daily_run_at', last_daily_run_at,
    'last_weekly_run_at', last_weekly_run_at
  )
  from public.sahbi_evolution_compass
  where id = 1;
$$;

-- Replaces the compass and stamps the run that produced it. The length check
-- is enforced here as well, so a buggy caller can never bloat the prompt.
create or replace function public.learning_compass_set(
  p_compass text,
  p_lessons_used int default 0,
  p_checksum text default null,
  p_kind text default 'daily'
)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_compass text := coalesce(p_compass, '');
  v_version int;
begin
  if char_length(v_compass) > 2000 then
    raise exception 'compass trop long: % caracteres', char_length(v_compass);
  end if;
  if p_kind is null or p_kind not in ('daily', 'weekly') then
    raise exception 'kind invalide: %', p_kind;
  end if;

  insert into public.sahbi_evolution_compass (
    id, compass, version, lessons_used, checksum,
    last_daily_run_at, last_weekly_run_at, updated_at
  )
  values (
    1,
    v_compass,
    1,
    greatest(0, coalesce(p_lessons_used, 0)),
    p_checksum,
    case when p_kind = 'daily' then now() else null end,
    case when p_kind = 'weekly' then now() else null end,
    now()
  )
  on conflict (id) do update
    set compass = excluded.compass,
        version = public.sahbi_evolution_compass.version + 1,
        lessons_used = excluded.lessons_used,
        checksum = excluded.checksum,
        last_daily_run_at = case
          when p_kind = 'daily' then now()
          else public.sahbi_evolution_compass.last_daily_run_at
        end,
        last_weekly_run_at = case
          when p_kind = 'weekly' then now()
          else public.sahbi_evolution_compass.last_weekly_run_at
        end,
        updated_at = now()
  returning version into v_version;

  return v_version;
end;
$$;

-- Which cycles are due, from the stored timestamps only (no cron state in the
-- app): the daily pass every 24 h, the weekly merge every 7 days.
create or replace function public.learning_runs_due(
  p_daily_hours int default 24,
  p_weekly_days int default 7
)
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'daily_due', last_daily_run_at is null
      or last_daily_run_at <= now() - make_interval(hours => greatest(1, p_daily_hours)),
    'weekly_due', last_weekly_run_at is null
      or last_weekly_run_at <= now() - make_interval(days => greatest(1, p_weekly_days)),
    'last_daily_run_at', last_daily_run_at,
    'last_weekly_run_at', last_weekly_run_at
  )
  from public.sahbi_evolution_compass
  where id = 1;
$$;

revoke all on table public.sahbi_learning_signals from public;
revoke all on table public.sahbi_distilled_lessons from public;
revoke all on table public.sahbi_evolution_compass from public;
revoke all on function public.learning_signal_add(uuid, text, text, text, text, jsonb, uuid) from public;
revoke all on function public.learning_lessons_upsert(text, text, text, numeric, int) from public;
revoke all on function public.learning_compass_get() from public;
revoke all on function public.learning_compass_set(text, int, text, text) from public;
revoke all on function public.learning_runs_due(int, int) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.sahbi_learning_signals from anon;
    revoke all on table public.sahbi_distilled_lessons from anon;
    revoke all on table public.sahbi_evolution_compass from anon;
    revoke all on function public.learning_signal_add(uuid, text, text, text, text, jsonb, uuid) from anon;
    revoke all on function public.learning_lessons_upsert(text, text, text, numeric, int) from anon;
    revoke all on function public.learning_compass_get() from anon;
    revoke all on function public.learning_compass_set(text, int, text, text) from anon;
    revoke all on function public.learning_runs_due(int, int) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.sahbi_learning_signals from authenticated;
    revoke all on table public.sahbi_distilled_lessons from authenticated;
    revoke all on table public.sahbi_evolution_compass from authenticated;
    revoke all on function public.learning_signal_add(uuid, text, text, text, text, jsonb, uuid) from authenticated;
    revoke all on function public.learning_lessons_upsert(text, text, text, numeric, int) from authenticated;
    revoke all on function public.learning_compass_get() from authenticated;
    revoke all on function public.learning_compass_set(text, int, text, text) from authenticated;
    revoke all on function public.learning_runs_due(int, int) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update on table public.sahbi_learning_signals to service_role;
    grant select, insert, update on table public.sahbi_distilled_lessons to service_role;
    grant select, insert, update on table public.sahbi_evolution_compass to service_role;
    grant execute on function public.learning_signal_add(uuid, text, text, text, text, jsonb, uuid) to service_role;
    grant execute on function public.learning_lessons_upsert(text, text, text, numeric, int) to service_role;
    grant execute on function public.learning_compass_get() to service_role;
    grant execute on function public.learning_compass_set(text, int, text, text) to service_role;
    grant execute on function public.learning_runs_due(int, int) to service_role;
  end if;
end;
$$;

-- ===== 0032_follow_up_jobs.sql =====
-- Follow-up on long tasks: the durable job loop also carries check-ins.
alter table public.scheduled_jobs drop constraint if exists scheduled_jobs_kind_check;
alter table public.scheduled_jobs
  add constraint scheduled_jobs_kind_check
  check (
    kind in (
      'morning_digest',
      'commitment_reminder',
      'overdue_follow_up',
      'background_task',
      'messages_retention',
      'follow_up'
    )
  );

-- ===== 0033_invite_tree.sql =====
-- Invite tree: father code -> children, with a hosting quota.
--
-- Every hosting code (a platform invite minted from the site, or an
-- account's own referral code) gets one row here. The row is the single
-- source of truth for "can this code still host?":
--   code_father_new = TRUE  -> the code can host children
--   code_father_new = FALSE -> its quota is complete, never a hosting code again
--
-- A father hosts at most `weights.max_children_per_code` children (default
-- 4). Children are user-owned: the child account's own referral code is its
-- row, parent_code points back to the father, and the child can host its
-- own children once activated. The +25 (weights.referral_credits) is paid
-- to the father when the child links its WhatsApp identity, exactly as
-- qualify_referral_rewards already does.
--
-- Idempotent. Review, then run in the Supabase SQL editor.

-- ---------------------------------------------------------------------------
-- 1. The tree table
-- ---------------------------------------------------------------------------

create table if not exists public.invite_tree (
  id uuid primary key default gen_random_uuid(),
  -- The hosting code itself (SAHBI-XXXXXX or any code known to resolve_inviter).
  code text unique not null,
  -- The account that owns the code.
  account_id uuid references public.accounts (id) on delete cascade,
  -- The father that introduced this code (null for a root).
  parent_code text,
  -- 'platform' = minted from the site, 'user' = an account's own code.
  origin text not null default 'user' check (origin in ('platform', 'user')),
  -- TRUE while the code can still host children.
  code_father_new boolean not null default true,
  children_count int not null default 0 check (children_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists invite_tree_parent_code_idx
  on public.invite_tree (parent_code);
create index if not exists invite_tree_account_id_idx
  on public.invite_tree (account_id);

alter table public.invite_tree enable row level security;

comment on table public.invite_tree is
  'Father/children hosting tree. code_father_new = FALSE once a code hosted its quota. RLS enabled, no policies: service role only.';
comment on column public.invite_tree.code_father_new is
  'TRUE while the code can host children; FALSE when its quota is complete.';

-- The quota lives in bot_config so it can change without a migration.
insert into public.bot_config (key, value, category, label)
values ('weights.max_children_per_code', '4', 'weights', 'Max children per hosting code')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Backfill from the existing data
-- ---------------------------------------------------------------------------

-- Every account's own referral code (user-owned hosting code).
insert into public.invite_tree (code, account_id, origin)
select upper(btrim(a.referral_code)), a.id, 'user'
from public.accounts a
where a.referral_code is not null and btrim(a.referral_code) <> ''
on conflict (code) do nothing;

-- Every minted invite code (platform code), keeping its minting parent.
insert into public.invite_tree (code, account_id, parent_code, origin)
select upper(btrim(i.code)), i.account_id, i.parent_code, 'platform'
from public.invit_codes i
on conflict (code) do nothing;

-- Every website invitation-form code.
insert into public.invite_tree (code, account_id, origin)
select upper(btrim(r.invite_code)), r.account_id, 'platform'
from public.invitation_requests r
on conflict (code) do nothing;

-- Children already recorded in the reward ledger.
with counts as (
  select upper(btrim(referral_code)) as code, count(*)::int as n
  from public.referral_rewards
  where btrim(coalesce(referral_code, '')) <> ''
  group by 1
)
update public.invite_tree t
set children_count = c.n,
    code_father_new = c.n < public.bot_config_int('weights.max_children_per_code', 4),
    updated_at = now()
from counts c
where t.code = c.code;

-- Link each child to the father that introduced it (earliest reward wins).
with links as (
  select distinct on (upper(btrim(a.referral_code)))
    upper(btrim(a.referral_code)) as child_code,
    upper(btrim(r.referral_code)) as father_code
  from public.referral_rewards r
  join public.accounts a on a.id = r.referred_account_id
  where a.referral_code is not null and btrim(a.referral_code) <> ''
    and btrim(coalesce(r.referral_code, '')) <> ''
  order by upper(btrim(a.referral_code)), r.created_at asc
)
update public.invite_tree t
set parent_code = l.father_code, updated_at = now()
from links l
where t.code = l.child_code
  and t.parent_code is distinct from l.father_code;

-- ---------------------------------------------------------------------------
-- 3. Keep the tree complete for new rows
-- ---------------------------------------------------------------------------

-- A new account brings its own (user-owned) hosting code.
create or replace function public.invite_tree_on_account()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.referral_code is not null and btrim(new.referral_code) <> '' then
    insert into public.invite_tree (code, account_id, origin)
    values (upper(btrim(new.referral_code)), new.id, 'user')
    on conflict (code) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists accounts_invite_tree on public.accounts;
create trigger accounts_invite_tree
  after insert on public.accounts
  for each row execute function public.invite_tree_on_account();

-- A newly minted platform invite joins the tree.
create or replace function public.invite_tree_on_invit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.invite_tree (code, account_id, parent_code, origin)
  values (upper(btrim(new.code)), new.account_id, new.parent_code, 'platform')
  on conflict (code) do nothing;
  return new;
end;
$$;

drop trigger if exists invit_codes_invite_tree on public.invit_codes;
create trigger invit_codes_invite_tree
  after insert on public.invit_codes
  for each row execute function public.invite_tree_on_invit();

-- A website invitation-form code joins the tree (and gets its account once linked).
create or replace function public.invite_tree_on_invitation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.invite_tree (code, account_id, origin)
  values (upper(btrim(new.invite_code)), new.account_id, 'platform')
  on conflict (code) do update
    set account_id = coalesce(public.invite_tree.account_id, excluded.account_id),
        updated_at = now();
  return new;
end;
$$;

drop trigger if exists invitation_requests_invite_tree on public.invitation_requests;
create trigger invitation_requests_invite_tree
  after insert or update of account_id on public.invitation_requests
  for each row execute function public.invite_tree_on_invitation();

-- ---------------------------------------------------------------------------
-- 4. Quota slot: take / release
-- ---------------------------------------------------------------------------

-- Reserves one child slot on a hosting code.
-- Returns { ok, reason, remaining }:
--   ok = false only when the code is known and its quota is complete.
-- Locks the row until the end of the transaction, so a concurrent
-- redemption cannot overfill the quota.
create or replace function public.invite_tree_take_slot(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_max int := public.bot_config_int('weights.max_children_per_code', 4);
  v_row public.invite_tree%rowtype;
begin
  if v_code = '' then
    return jsonb_build_object('ok', false, 'reason', 'missing_code', 'remaining', 0);
  end if;

  select * into v_row from public.invite_tree where code = v_code for update;

  if not found then
    -- Unknown code: keep the previous behaviour, the caller resolves it.
    return jsonb_build_object('ok', true, 'reason', 'untracked', 'remaining', null);
  end if;

  if not v_row.code_father_new then
    return jsonb_build_object('ok', false, 'reason', 'quota_exhausted', 'remaining', 0);
  end if;

  update public.invite_tree
    set children_count = children_count + 1,
        code_father_new = (children_count + 1) < v_max,
        updated_at = now()
    where id = v_row.id
    returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'reason', 'taken',
    'remaining', greatest(v_max - v_row.children_count, 0)
  );
end;
$$;

-- Gives a slot back when the reward insert lost a duplicate race.
-- Safe: take_slot holds the row lock until the end of this transaction.
create or replace function public.invite_tree_release_slot(p_code text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.invite_tree
    set children_count = greatest(children_count - 1, 0),
        code_father_new = true,
        updated_at = now()
    where code = upper(btrim(coalesce(p_code, '')))
      and children_count > 0;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Enforce the quota in the reward path
-- ---------------------------------------------------------------------------

-- Same as 0022, plus: a slot is taken on the hosting code before the
-- reward row is written, and the child is attached under its father.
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
  v_reward int := public.bot_config_int('weights.referral_credits', 25);
  v_max int := public.bot_config_int('weights.max_referral_rewards', 4);
  v_count int;
  v_slot jsonb;
  v_child_code text;
begin
  if p_host_account_id is null
     or p_referred_account_id is null
     or p_host_account_id = p_referred_account_id then
    return false;
  end if;

  select count(*) into v_count
  from public.referral_rewards
  where host_account_id = p_host_account_id;

  if v_count >= v_max then
    return false;
  end if;

  -- Hosting quota of this code: a completed code never hosts again.
  v_slot := public.invite_tree_take_slot(p_referral_code);
  if not coalesce((v_slot ->> 'ok')::boolean, false) then
    return false;
  end if;

  insert into public.referral_rewards
    (host_account_id, referred_account_id, referral_code, amount, status)
  values
    (p_host_account_id, p_referred_account_id, coalesce(p_referral_code, ''), v_reward, 'pending')
  on conflict (host_account_id, referred_account_id) do nothing
  returning id into v_id;

  if v_id is null then
    -- Duplicate pair: nothing was written, give the slot back.
    perform public.invite_tree_release_slot(p_referral_code);
    return false;
  end if;

  -- The child is user-owned: its own code becomes a hosting code whose
  -- father is the code that introduced it.
  select a.referral_code into v_child_code
  from public.accounts a
  where a.id = p_referred_account_id;

  if v_child_code is not null and btrim(v_child_code) <> '' then
    update public.invite_tree
      set parent_code = upper(btrim(p_referral_code)), updated_at = now()
      where code = upper(btrim(v_child_code))
        and (parent_code is null or parent_code = upper(btrim(p_referral_code)));
  end if;

  return true;
end;
$$;

-- Same resolver as 0022, but a code whose quota is complete is not a
-- hosting code anymore.
create or replace function public.resolve_inviter(p_referral text)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_referral text := upper(btrim(coalesce(p_referral, '')));
  v_id uuid;
begin
  if v_referral = '' then
    return null;
  end if;

  if exists (
    select 1 from public.invite_tree t
    where t.code = v_referral and not t.code_father_new
  ) then
    return null;
  end if;

  select a.id into v_id
  from public.accounts a
  where a.referral_code = v_referral
  limit 1;

  if v_id is null then
    select i.account_id into v_id
    from public.invit_codes i
    where i.code = v_referral and i.account_id is not null
    limit 1;
  end if;

  if v_id is null then
    select r.account_id into v_id
    from public.invitation_requests r
    where r.invite_code = v_referral and r.account_id is not null
    limit 1;
  end if;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Permissions
-- ---------------------------------------------------------------------------

revoke all on function public.invite_tree_take_slot(text) from public;
revoke all on function public.invite_tree_release_slot(text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.invite_tree_take_slot(text) to service_role;
    grant execute on function public.invite_tree_release_slot(text) to service_role;
  end if;
end;
$$;


-- ===========================================================================
-- Migration 0040: recurring tasks / routines
-- ===========================================================================

-- Recurring reminders and routines: daily/weekly/every-N-days, several times
-- a day, and prayer times (computed offline per Tunisian city).
--
-- Each recurring task is one row here plus one durable `recurring_reminder`
-- job in `scheduled_jobs` for its next occurrence. The job loop chains the
-- next occurrence on every run, idempotent on `recurring:<task>:<runAt>`.
--
-- Idempotent: safe to re-run.

alter table public.scheduled_jobs drop constraint if exists scheduled_jobs_kind_check;
alter table public.scheduled_jobs
  add constraint scheduled_jobs_kind_check
  check (
    kind in (
      'morning_digest',
      'commitment_reminder',
      'overdue_follow_up',
      'background_task',
      'messages_retention',
      'follow_up',
      'recurring_reminder'
    )
  );

create table if not exists public.recurring_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  title text not null,
  rule jsonb not null,
  timezone text not null default 'Africa/Tunis',
  status text not null default 'active'
    check (status in ('active', 'paused', 'cancelled')),
  next_run_at timestamptz,
  last_run_at timestamptz,
  source text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists recurring_tasks_user_id_idx
  on public.recurring_tasks (user_id, status);
create index if not exists recurring_tasks_status_next_run_at_idx
  on public.recurring_tasks (status, next_run_at);

-- Service-role only, like every other table: RLS on, zero policies.
alter table public.recurring_tasks enable row level security;

comment on table public.recurring_tasks is
  'Recurring reminders/routines (rule jsonb: interval, daily, weekly, daily_times, prayer). RLS enabled with no policies: service role only.';

