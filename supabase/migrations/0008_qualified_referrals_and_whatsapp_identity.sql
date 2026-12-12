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
