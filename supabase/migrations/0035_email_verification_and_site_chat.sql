-- Email verification and the 10-reply trial of the site chat.
--
-- Two features that share one idea: an anonymous visitor can talk to Sahbi on
-- sahbi.tn, but the free trial is bounded (10 real answers) until the account
-- is activated by email. Activation sends a 6-digit code to the address, then
-- opens (or reopens) the account that belongs to that email:
--   * new email  -> open_account_session() -> 200 welcome credits + code
--   * known email-> the same account and its primary session code, no new grant
--
-- The codes are stored as HMAC-SHA256 hex digests computed server-side; the
-- plain code never touches the database. Same security model as 0003: RLS on,
-- no policies, service role only.
--
-- Idempotent. Review, then run in the Supabase SQL editor.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

create table if not exists public.email_verification_codes (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  -- HMAC-SHA256(email:code) hex digest, computed by the API.
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0 check (attempts >= 0),
  consumed_at timestamptz,
  request_ip text,
  created_at timestamptz not null default now()
);

create index if not exists email_verification_codes_email_idx
  on public.email_verification_codes (lower(email), created_at desc);

alter table public.email_verification_codes enable row level security;

comment on table public.email_verification_codes is
  'One row per 6-digit email code. Only the HMAC digest is stored. Service role only.';

-- The account an email owns (one email = one account).
alter table public.accounts add column if not exists email text;

create unique index if not exists accounts_email_unique
  on public.accounts (lower(email))
  where email is not null;

-- Anonymous visitors of the site chat and their reply budget.
create table if not exists public.site_chat_visitors (
  visitor_id text primary key,
  replies int not null default 0 check (replies >= 0),
  activated_at timestamptz,
  account_id uuid references public.accounts (id) on delete set null,
  email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.site_chat_visitors enable row level security;

comment on table public.site_chat_visitors is
  'Site chat trial budget: 10 free bot replies per visitor until activation. Service role only.';

-- ---------------------------------------------------------------------------
-- 2. Email codes: issue + consume
-- ---------------------------------------------------------------------------

-- Issues a code, invalidating the previous unconsumed ones.
-- Returns { ok, reason, expiresAt, retryAfterSeconds }.
create or replace function public.email_code_issue(
  p_email text,
  p_code_hash text,
  p_ttl_seconds int default 900,
  p_window_seconds int default 3600,
  p_max_per_window int default 5,
  p_ip text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_window int := greatest(coalesce(p_window_seconds, 3600), 60);
  v_ttl int := greatest(coalesce(p_ttl_seconds, 900), 60);
  v_count int;
  v_retry int;
begin
  if v_email = '' or position('@' in v_email) = 0 or length(v_email) > 200 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_email');
  end if;

  if p_code_hash is null or length(btrim(p_code_hash)) < 32 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_hash');
  end if;

  select count(*) into v_count
  from public.email_verification_codes c
  where lower(c.email) = v_email
    and c.created_at > now() - make_interval(secs => v_window);

  if v_count >= greatest(coalesce(p_max_per_window, 5), 1) then
    select ceil(extract(epoch from (
      min(c.created_at) + make_interval(secs => v_window) - now()
    )))::int
      into v_retry
    from public.email_verification_codes c
    where lower(c.email) = v_email
      and c.created_at > now() - make_interval(secs => v_window);

    return jsonb_build_object(
      'ok', false,
      'reason', 'too_many',
      'retryAfterSeconds', greatest(coalesce(v_retry, 60), 1)
    );
  end if;

  -- A new code replaces every previous pending one.
  update public.email_verification_codes
    set consumed_at = now()
    where lower(email) = v_email and consumed_at is null;

  insert into public.email_verification_codes (email, code_hash, expires_at, request_ip)
  values (
    v_email,
    btrim(p_code_hash),
    now() + make_interval(secs => v_ttl),
    nullif(btrim(coalesce(p_ip, '')), '')
  );

  return jsonb_build_object('ok', true, 'ttlSeconds', v_ttl);
end;
$$;

-- Checks a code with a per-code attempt budget.
-- Returns { ok, reason, attemptsLeft } where reason is one of
-- missing | expired | mismatch | too_many.
create or replace function public.email_code_consume(
  p_email text,
  p_code_hash text,
  p_max_attempts int default 5
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_max int := greatest(coalesce(p_max_attempts, 5), 1);
  v_row public.email_verification_codes%rowtype;
begin
  select * into v_row
  from public.email_verification_codes c
  where lower(c.email) = v_email and c.consumed_at is null
  order by c.created_at desc
  limit 1
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'missing');
  end if;

  if v_row.expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;

  if v_row.attempts >= v_max then
    return jsonb_build_object('ok', false, 'reason', 'too_many', 'attemptsLeft', 0);
  end if;

  if v_row.code_hash <> btrim(coalesce(p_code_hash, '')) then
    update public.email_verification_codes
      set attempts = attempts + 1
      where id = v_row.id;
    return jsonb_build_object(
      'ok', false,
      'reason', 'mismatch',
      'attemptsLeft', greatest(v_max - (v_row.attempts + 1), 0)
    );
  end if;

  update public.email_verification_codes
    set consumed_at = now(), attempts = attempts + 1
    where id = v_row.id;

  return jsonb_build_object('ok', true, 'email', v_email);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Email account: open or reopen
-- ---------------------------------------------------------------------------

-- Returns the account summary of the email, creating it on first activation.
-- New accounts get the normal welcome grant through open_account_session()
-- (200 credits) and, when a referral is given, the usual pending referral.
-- Shape: account_summary(...) + { code, created }.
create or replace function public.open_email_account(
  p_email text,
  p_referral text default null,
  p_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_account_id uuid;
  v_code text;
  v_new_code text := public.sahbi_normalize_code(p_code);
  v_summary jsonb;
begin
  if v_email = '' or position('@' in v_email) = 0 or length(v_email) > 200 then
    raise exception 'Email invalide.';
  end if;

  select a.id into v_account_id
  from public.accounts a
  where lower(a.email) = v_email
  limit 1;

  if v_account_id is not null then
    select c.code into v_code
    from public.account_codes c
    where c.account_id = v_account_id
    order by c.is_primary desc, c.created_at asc
    limit 1;

    v_summary := public.account_summary(v_code);
    return jsonb_set(v_summary, '{code}', to_jsonb(v_code), true)
      || jsonb_build_object('created', false);
  end if;

  if v_new_code is null or length(v_new_code) < 12 then
    v_new_code := 'CONNECT:' || replace(gen_random_uuid()::text, '-', '');
  end if;

  v_summary := public.open_account_session(v_new_code, p_referral);

  select c.account_id into v_account_id
  from public.account_codes c
  where c.code = v_new_code;

  update public.accounts
    set email = v_email, updated_at = now()
    where id = v_account_id
      and not exists (
        select 1 from public.accounts x
        where lower(x.email) = v_email and x.id <> v_account_id
      );

  return jsonb_set(v_summary, '{code}', to_jsonb(v_new_code), true)
    || jsonb_build_object('created', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Site chat trial budget
-- ---------------------------------------------------------------------------

-- Takes one reply from the visitor budget.
-- Returns { allowed, activated, replies, remaining, reason }.
create or replace function public.site_chat_take_reply(
  p_visitor text,
  p_limit int default 10
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_visitor text := lower(btrim(coalesce(p_visitor, '')));
  v_limit int := greatest(coalesce(p_limit, 10), 0);
  v_row public.site_chat_visitors%rowtype;
begin
  if v_visitor = '' or length(v_visitor) < 8 or length(v_visitor) > 80 then
    return jsonb_build_object(
      'allowed', false, 'activated', false, 'reason', 'missing_visitor',
      'replies', 0, 'remaining', 0
    );
  end if;

  insert into public.site_chat_visitors (visitor_id)
  values (v_visitor)
  on conflict (visitor_id) do nothing;

  select * into v_row
  from public.site_chat_visitors
  where visitor_id = v_visitor
  for update;

  if v_row.activated_at is not null then
    return jsonb_build_object(
      'allowed', true, 'activated', true, 'reason', 'activated',
      'replies', v_row.replies, 'remaining', null
    );
  end if;

  if v_row.replies >= v_limit then
    return jsonb_build_object(
      'allowed', false, 'activated', false, 'reason', 'limit_reached',
      'replies', v_row.replies, 'remaining', 0
    );
  end if;

  update public.site_chat_visitors
    set replies = replies + 1, updated_at = now()
    where visitor_id = v_visitor
    returning * into v_row;

  return jsonb_build_object(
    'allowed', true,
    'activated', false,
    'reason', 'taken',
    'replies', v_row.replies,
    'remaining', greatest(v_limit - v_row.replies, 0)
  );
end;
$$;

-- Gives the reply back when the model call failed (nothing was shown).
create or replace function public.site_chat_release_reply(p_visitor text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_visitor text := lower(btrim(coalesce(p_visitor, '')));
  v_row public.site_chat_visitors%rowtype;
begin
  update public.site_chat_visitors
    set replies = greatest(replies - 1, 0), updated_at = now()
    where visitor_id = v_visitor
      and replies > 0
      and activated_at is null
    returning * into v_row;

  if v_row.visitor_id is null then
    return jsonb_build_object('ok', false);
  end if;

  return jsonb_build_object('ok', true, 'replies', v_row.replies);
end;
$$;

-- Lifts the trial limit for a visitor once the email is verified.
create or replace function public.site_chat_activate(
  p_visitor text,
  p_account_id uuid,
  p_email text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_visitor text := lower(btrim(coalesce(p_visitor, '')));
begin
  if v_visitor = '' or length(v_visitor) < 8 or length(v_visitor) > 80 then
    return jsonb_build_object('ok', false, 'reason', 'missing_visitor');
  end if;

  insert into public.site_chat_visitors (visitor_id)
  values (v_visitor)
  on conflict (visitor_id) do nothing;

  update public.site_chat_visitors
    set activated_at = coalesce(activated_at, now()),
        account_id = coalesce(p_account_id, account_id),
        email = coalesce(nullif(lower(btrim(coalesce(p_email, ''))), ''), email),
        updated_at = now()
    where visitor_id = v_visitor;

  return jsonb_build_object('ok', true);
end;
$$;

-- Read-only view of the visitor state (no increment).
create or replace function public.site_chat_state(
  p_visitor text,
  p_limit int default 10
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_visitor text := lower(btrim(coalesce(p_visitor, '')));
  v_limit int := greatest(coalesce(p_limit, 10), 0);
  v_row public.site_chat_visitors%rowtype;
begin
  select * into v_row
  from public.site_chat_visitors
  where visitor_id = v_visitor;

  if not found then
    return jsonb_build_object(
      'activated', false, 'replies', 0, 'remaining', v_limit
    );
  end if;

  return jsonb_build_object(
    'activated', v_row.activated_at is not null,
    'replies', v_row.replies,
    'remaining', case
      when v_row.activated_at is not null then null
      else greatest(v_limit - v_row.replies, 0)
    end
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Permissions
-- ---------------------------------------------------------------------------

revoke all on function public.email_code_issue(text, text, int, int, int, text) from public;
revoke all on function public.email_code_consume(text, text, int) from public;
revoke all on function public.open_email_account(text, text, text) from public;
revoke all on function public.site_chat_take_reply(text, int) from public;
revoke all on function public.site_chat_release_reply(text) from public;
revoke all on function public.site_chat_activate(text, uuid, text) from public;
revoke all on function public.site_chat_state(text, int) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.email_code_issue(text, text, int, int, int, text) to service_role;
    grant execute on function public.email_code_consume(text, text, int) to service_role;
    grant execute on function public.open_email_account(text, text, text) to service_role;
    grant execute on function public.site_chat_take_reply(text, int) to service_role;
    grant execute on function public.site_chat_release_reply(text) to service_role;
    grant execute on function public.site_chat_activate(text, uuid, text) to service_role;
    grant execute on function public.site_chat_state(text, int) to service_role;
  end if;
end;
$$;
