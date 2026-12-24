-- Re-entry by phone for the invitation form ("Devenir mon ami").
--
-- Before this, a number that already owned an account could still mint a
-- second invitation code: create_invitation_request only looked at
-- invitation_requests. Now both layers agree:
--   * find_account_by_phone() normalizes the number and matches
--     account_identities in every stored form (+216…, 216…, national part),
--   * create_invitation_request() returns the account's original code with
--     its real balance instead of inserting anything.
--
-- The TypeScript route applies the same check before calling the RPC, so the
-- hole is closed even before this SQL is applied; once applied it is closed
-- for every caller.

-- Digits only, the one normalization used everywhere below.
create or replace function public.sahbi_phone_digits(p_phone text)
returns text
language sql
immutable
as $$
  select regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')
$$;

-- The account behind a number, in any stored format.
-- Shape: { found, account_id?, code?, whatsapp_code?, credits?, plan?, exhausted? }
create or replace function public.find_account_by_phone(p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_digits text := public.sahbi_phone_digits(p_phone);
  v_account public.accounts%rowtype;
  v_code text;
begin
  if length(v_digits) < 8 then
    return jsonb_build_object('found', false);
  end if;

  select a.* into v_account
  from public.account_identities i
  join public.accounts a on a.id = i.account_id
  where public.sahbi_phone_digits(i.phone) = v_digits
     or public.sahbi_phone_digits(i.phone) = '216' || right(v_digits, 8)
     or right(public.sahbi_phone_digits(i.phone), 8) = right(v_digits, 8)
  order by (public.sahbi_phone_digits(i.phone) = v_digits) desc
  limit 1;

  if v_account.id is null then
    return jsonb_build_object('found', false);
  end if;

  select c.code into v_code
  from public.account_codes c
  where c.account_id = v_account.id
  order by c.is_primary desc, c.created_at asc
  limit 1;

  return jsonb_build_object(
    'found', true,
    'account_id', v_account.id,
    'code', coalesce(v_account.referral_code, v_code),
    'whatsapp_code', v_code,
    'credits', v_account.credits,
    'plan', v_account.plan,
    'exhausted', v_account.credits <= 0
  );
end;
$$;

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
  v_digits text := public.sahbi_phone_digits(p_whatsapp);
  v_whatsapp text;
  v_account jsonb;
  v_code text;
  v_row public.invitation_requests%rowtype;
begin
  -- Same normalization as the API: keep a real international prefix, add
  -- +216 only when the person typed a local number.
  if btrim(coalesce(p_whatsapp, '')) like '+%' or left(v_digits, 3) = '216' then
    v_whatsapp := '+' || v_digits;
  else
    v_whatsapp := '+216' || right(v_digits, 8);
  end if;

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
  if length(v_digits) < 8 then
    raise exception 'Numéro WhatsApp invalide.';
  end if;
  if not coalesce(p_accepted_terms, false) then
    raise exception 'Il faut accepter les conditions.';
  end if;

  -- A number that already owns an account never gets a second code.
  v_account := public.find_account_by_phone(v_whatsapp);
  if coalesce((v_account ->> 'found')::boolean, false) then
    return jsonb_build_object(
      'created', false,
      'existing_account', true,
      'exhausted', coalesce((v_account ->> 'exhausted')::boolean, false),
      'credits', coalesce((v_account ->> 'credits')::int, 0),
      'plan', coalesce(v_account ->> 'plan', 'free'),
      'request', jsonb_build_object(
        'invite_code', v_account ->> 'code',
        'first_name', v_first,
        'last_name', v_last,
        'created_at', now()
      )
    );
  end if;

  -- Same person coming back: the previous request (even stored with another
  -- phone format) is returned as is, never re-minted.
  select * into v_row
  from public.invitation_requests
  where whatsapp = v_whatsapp
     or email = v_email
     or right(public.sahbi_phone_digits(whatsapp), 8) = right(v_digits, 8)
  order by (whatsapp = v_whatsapp or email = v_email) desc, created_at asc
  limit 1;

  if found then
    return jsonb_build_object('created', false, 'request', to_jsonb(v_row));
  end if;

  v_code := public.sahbi_new_referral_code();

  insert into public.invitation_requests
    (first_name, last_name, email, help_area, governorate, whatsapp, accepted_terms, invite_code)
  values
    (v_first, v_last, v_email, v_help, v_gov, v_whatsapp, true, v_code)
  returning * into v_row;

  return jsonb_build_object('created', true, 'request', to_jsonb(v_row));
exception when unique_violation then
  select * into v_row
  from public.invitation_requests
  where whatsapp = v_whatsapp
     or email = v_email
     or right(public.sahbi_phone_digits(whatsapp), 8) = right(v_digits, 8)
  order by (whatsapp = v_whatsapp or email = v_email) desc, created_at asc
  limit 1;
  return jsonb_build_object('created', false, 'request', to_jsonb(v_row));
end;
$$;

revoke all on function public.sahbi_phone_digits(text) from public;
revoke all on function public.find_account_by_phone(text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.sahbi_phone_digits(text) to service_role;
    grant execute on function public.find_account_by_phone(text) to service_role;
  end if;
end;
$$;
