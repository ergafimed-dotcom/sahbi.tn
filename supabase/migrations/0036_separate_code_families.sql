-- Separate the code families (one code, one job).
--
-- Before this migration the same SAHBI-XXXXXX shape was minted for three
-- different things: the invitation code of the /inviter form, the account's
-- referral code, and (through account_codes.short_code) the WhatsApp chat
-- activation code. People could not tell which code did what, and the bot
-- could not either.
--
-- After this migration:
--   SAHBI-XXXXXX        -> WhatsApp chat activation only (account_codes.short_code)
--   WA.ME-REF-XXXXXXXX  -> invitation / referral only (QR + WhatsApp share)
--   6 digits by email   -> email verification only (email_verification_codes,
--                          its own table; it never links a WhatsApp identity
--                          and never consumes an invitation slot)
--
-- What it does:
--   1. New invitation code format + minting function.
--   2. Renames every existing invitation/referral code (accounts.referral_code,
--      invitation_requests.invite_code, invit_codes.code, invite_tree,
--      referral_rewards) to WA.ME-REF-XXXXXXXX and records the old code as an
--      alias so links already shared keep working.
--   3. resolve_inviter() understands both the new format and legacy aliases.
--   4. create_invitation_request() mints WA.ME-REF-XXXXXXXX.
--   5. accounts.referral_code defaults to the new format.
--
-- Idempotent. Review, then run in the Supabase SQL editor.

-- ---------------------------------------------------------------------------
-- 1. The invitation code family
-- ---------------------------------------------------------------------------

create or replace function public.sahbi_new_referral_code()
returns text
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  candidate text;
  i int;
begin
  loop
    candidate := 'WA.ME-REF-';
    for i in 1..8 loop
      candidate := candidate || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.accounts where referral_code = candidate)
      and not exists (select 1 from public.invit_codes where code = candidate)
      and not exists (select 1 from public.invitation_requests where invite_code = candidate)
      and not exists (select 1 from public.invite_tree where code = candidate);
  end loop;
  return candidate;
end;
$$;

-- Legacy code -> new code, so an already shared SAHBI-XXXXXX invitation keeps
-- resolving after the rename.
create table if not exists public.referral_code_aliases (
  old_code text primary key,
  new_code text not null,
  created_at timestamptz not null default now()
);

create index if not exists referral_code_aliases_new_idx
  on public.referral_code_aliases (new_code);

alter table public.referral_code_aliases enable row level security;

comment on table public.referral_code_aliases is
  'Old invitation codes (pre-split SAHBI-XXXXXX) mapped to their WA.ME-REF-XXXXXXXX code. Service role only.';

-- Canonical invitation input: WA.ME-REF-XXXXXXXX.
-- Accepts any case, dots/dashes/spaces, a repeated prefix, or a legacy alias.
create or replace function public.sahbi_ref_normalize(p_code text)
returns text
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_raw text := upper(btrim(coalesce(p_code, '')));
  v_compact text := regexp_replace(upper(btrim(coalesce(p_code, ''))), '[^A-Z0-9]', '', 'g');
  v_alias text;
begin
  if v_raw = '' then
    return null;
  end if;

  -- Legacy invitation code (exact, or its dash/prefix normalised).
  select a.new_code into v_alias
  from public.referral_code_aliases a
  where a.old_code = v_raw
     or a.old_code = case
          when v_compact like 'SAHBI%' and length(v_compact) = 11
            then 'SAHBI-' || substr(v_compact, 6)
          else '~none~'
        end
  limit 1;
  if v_alias is not null then
    return v_alias;
  end if;

  while v_compact like 'WAMEREF%' loop
    v_compact := substr(v_compact, 8);
  end loop;
  while v_compact like 'SAHBI%' loop
    v_compact := substr(v_compact, 6);
  end loop;
  if v_compact ~ '^[A-Z0-9]{8}$' then
    return 'WA.ME-REF-' || v_compact;
  end if;
  return v_raw;
end;
$$;

-- Deterministic rename target for one legacy code (collision-checked against
-- the live tables, so running the backfill twice never maps differently).
create or replace function public.sahbi_legacy_ref_to_new(p_old text)
returns text
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  v_old text := upper(btrim(coalesce(p_old, '')));
  v_try int := 0;
  v_new text;
begin
  if v_old = '' then
    return null;
  end if;
  if v_old like 'WA.ME-REF-%' then
    return v_old;
  end if;
  loop
    v_new := 'WA.ME-REF-' || upper(substr(md5(v_old || ':' || v_try), 1, 8));
    exit when v_try >= 25
      or (
        not exists (select 1 from public.accounts where referral_code = v_new)
        and not exists (select 1 from public.invit_codes where code = v_new)
        and not exists (select 1 from public.invitation_requests where invite_code = v_new)
        and not exists (select 1 from public.invite_tree where code = v_new)
      );
    v_try := v_try + 1;
  end loop;
  return v_new;
end;
$$;

-- Moves every reference of one code to another in a single transaction.
create or replace function public.rename_referral_code(p_old text, p_new text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old text := upper(btrim(coalesce(p_old, '')));
  v_new text := upper(btrim(coalesce(p_new, '')));
begin
  if v_old = '' or v_new = '' or v_old = v_new then
    return;
  end if;

  update public.accounts
  set referral_code = v_new, updated_at = now()
  where upper(btrim(referral_code)) = v_old;

  update public.invitation_requests
  set invite_code = v_new, updated_at = now()
  where upper(btrim(invite_code)) = v_old;

  update public.invit_codes
  set code = v_new
  where upper(btrim(code)) = v_old;

  update public.invit_codes
  set parent_code = v_new
  where upper(btrim(parent_code)) = v_old;

  update public.invite_tree
  set code = v_new, updated_at = now()
  where upper(btrim(code)) = v_old;

  update public.invite_tree
  set parent_code = v_new, updated_at = now()
  where upper(btrim(parent_code)) = v_old;

  update public.referral_rewards
  set referral_code = v_new
  where upper(btrim(referral_code)) = v_old;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Backfill: every invitation/referral code becomes WA.ME-REF-XXXXXXXX
-- ---------------------------------------------------------------------------

do $$
declare
  v_old text;
  v_new text;
  v_done text[] := '{}';
begin
  for v_old in
    select c from (
      select upper(btrim(referral_code)) as c from public.accounts
      union
      select upper(btrim(invite_code)) from public.invitation_requests
      union
      select upper(btrim(code)) from public.invit_codes
      union
      select upper(btrim(code)) from public.invite_tree
      union
      select upper(btrim(parent_code)) from public.invite_tree where parent_code is not null
      union
      select upper(btrim(referral_code)) from public.referral_rewards
    ) x
    where c <> ''
      and c not like 'WA.ME-REF-%'
      and c not like 'CONNECT:%'
    order by c
  loop
    if v_old = any(v_done) then
      continue;
    end if;
    -- A parent reference renamed by an earlier child: nothing left to move.
    if not (
      exists (select 1 from public.accounts where upper(btrim(referral_code)) = v_old)
      or exists (select 1 from public.invitation_requests where upper(btrim(invite_code)) = v_old)
      or exists (select 1 from public.invit_codes where upper(btrim(code)) = v_old or upper(btrim(parent_code)) = v_old)
      or exists (select 1 from public.invite_tree where upper(btrim(code)) = v_old or upper(btrim(parent_code)) = v_old)
      or exists (select 1 from public.referral_rewards where upper(btrim(referral_code)) = v_old)
    ) then
      continue;
    end if;
    v_new := public.sahbi_legacy_ref_to_new(v_old);
    if v_new is null or v_new = v_old then
      continue;
    end if;
    perform public.rename_referral_code(v_old, v_new);
    insert into public.referral_code_aliases (old_code, new_code)
    values (v_old, v_new)
    on conflict (old_code) do update set new_code = excluded.new_code;
    v_done := v_done || v_old;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Resolver understands the new family and legacy aliases
-- ---------------------------------------------------------------------------

create or replace function public.resolve_inviter(p_referral text)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_referral text := public.sahbi_ref_normalize(p_referral);
  v_id uuid;
begin
  if v_referral is null or v_referral = '' then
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
-- 4. The invitation form mints WA.ME-REF-XXXXXXXX
-- ---------------------------------------------------------------------------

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
  where whatsapp = v_whatsapp or email = v_email
  limit 1;
  return jsonb_build_object('created', false, 'request', to_jsonb(v_row));
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. New accounts get the invitation family by default
-- ---------------------------------------------------------------------------

alter table public.accounts
  alter column referral_code set default public.sahbi_new_referral_code();

comment on table public.invitation_requests is
  'Website invitation form: one row per person, with the minted WA.ME-REF-XXXXXXXX code. RLS enabled with no policies: service role only.';

-- ---------------------------------------------------------------------------
-- 6. Permissions
-- ---------------------------------------------------------------------------

revoke all on function public.sahbi_new_referral_code() from public;
revoke all on function public.sahbi_ref_normalize(text) from public;
revoke all on function public.sahbi_legacy_ref_to_new(text) from public;
revoke all on function public.rename_referral_code(text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.sahbi_new_referral_code() to service_role;
    grant execute on function public.sahbi_ref_normalize(text) to service_role;
    grant execute on function public.sahbi_legacy_ref_to_new(text) to service_role;
    grant execute on function public.rename_referral_code(text, text) to service_role;
    grant select, insert, update, delete on public.referral_code_aliases to service_role;
  end if;
end;
$$;
