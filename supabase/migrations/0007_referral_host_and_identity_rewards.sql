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
