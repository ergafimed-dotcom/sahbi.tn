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
