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
