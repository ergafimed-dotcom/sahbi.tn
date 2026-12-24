-- Restore the original code families and add invite_tree."Father_free".
--
-- 0036 had swapped the two families: the father/invitation codes became
-- WA.ME-REF, and SAHBI was left for the short WhatsApp chat ref. The final
-- rule is the opposite:
--
--   SAHBI-XXXXXX        -> the father code: WhatsApp chat activation AND the
--                          hosting/invitation code (accounts.referral_code,
--                          invitation_requests.invite_code, invit_codes,
--                          invite_tree, referral_rewards). It hosts the 4
--                          child slots.
--   WA.ME-REF-XXXXXX    -> the short conversion ref (account_codes.short_code,
--                          always 6 characters): turns into a wa.me link / QR.
--                          It is NOT an activation code and never enters the
--                          invite tree.
--   6 digits by email   -> email verification only (email_verification_codes).
--
-- What this migration does:
--   1. Deletes the single QA account created after 0036.
--   2. Reverses every rename recorded in referral_code_aliases (no row lost,
--      every father/child relation preserved).
--   3. Reverses the alias table itself (WA.ME-REF -> SAHBI) so links shared
--      during the swap keep converting.
--   4. Mints SAHBI-XXXXXX again (default, invitation form) and resolves
--      invitations from the invite tree.
--   5. Adds invite_tree."Father_free" ('FREE' = no real WhatsApp number,
--      'NOT' = linked to a real, activated WhatsApp number) and keeps it up
--      to date when an identity is linked.
--
-- Idempotent. Review, then run in the Supabase SQL editor.

-- ---------------------------------------------------------------------------
-- 1. The QA account created after 0036 (no alias, no identity, no children)
-- ---------------------------------------------------------------------------

delete from public.accounts
where email = 'delivered+split@resend.dev';

-- ---------------------------------------------------------------------------
-- 2. Restore every renamed code from the alias ledger
-- ---------------------------------------------------------------------------

do $$
declare
  r record;
begin
  if to_regclass('public.referral_code_aliases') is null then
    return;
  end if;

  for r in
    select old_code, new_code
    from public.referral_code_aliases
    where old_code like 'SAHBI-%'
    order by old_code
  loop
    -- The target must be free everywhere, including the other alias rows
    -- (this row itself is excluded by new_code <> r.new_code).
    if exists (select 1 from public.accounts where upper(btrim(referral_code)) = r.old_code)
       or exists (select 1 from public.invitation_requests where upper(btrim(invite_code)) = r.old_code)
       or exists (select 1 from public.invit_codes where upper(btrim(code)) = r.old_code or upper(btrim(parent_code)) = r.old_code)
       or exists (select 1 from public.invite_tree where upper(btrim(code)) = r.old_code or upper(btrim(parent_code)) = r.old_code)
       or exists (select 1 from public.referral_rewards where upper(btrim(referral_code)) = r.old_code)
       or exists (
         select 1 from public.referral_code_aliases a
         where a.old_code = r.old_code and a.new_code <> r.new_code
       )
    then
      raise exception '0037: code % already in use, refusing to restore', r.old_code;
    end if;

    perform public.rename_referral_code(r.new_code, r.old_code);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Reverse the alias ledger: WA.ME-REF-XXXXXXXX -> SAHBI-XXXXXX
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regclass('public.referral_code_aliases') is null then
    return;
  end if;

  create temp table _sahbi_alias_reverse on commit drop as
    select new_code as old_code, old_code as new_code, created_at
    from public.referral_code_aliases
    where old_code like 'SAHBI-%';

  delete from public.referral_code_aliases;

  insert into public.referral_code_aliases (old_code, new_code, created_at)
  select old_code, new_code, created_at
  from _sahbi_alias_reverse
  on conflict (old_code) do update set new_code = excluded.new_code;
end
$$;

comment on table public.referral_code_aliases is
  'Legacy conversion codes (WA.ME-REF-XXXXXXXX shared during the 0036 swap) mapped to their SAHBI-XXXXXX father code. Service role only.';

-- ---------------------------------------------------------------------------
-- 4. SAHBI is the canonical family again
-- ---------------------------------------------------------------------------

-- Mint SAHBI-XXXXXX (6 characters) again.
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
    candidate := 'SAHBI-';
    for i in 1..6 loop
      candidate := candidate || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.accounts where referral_code = candidate)
      and not exists (select 1 from public.invit_codes where code = candidate)
      and not exists (select 1 from public.invitation_requests where invite_code = candidate)
      and not exists (select 1 from public.invite_tree where code = candidate)
      and not exists (
        select 1 from public.referral_code_aliases
        where old_code = candidate or new_code = candidate
      );
  end loop;
  return candidate;
end;
$$;

-- SAHBI-XXXXXX stays as is; a legacy WA.ME-REF conversion code maps back to it.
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

  -- A conversion code shared during the swap resolves to its SAHBI father.
  select a.new_code into v_alias
  from public.referral_code_aliases a
  where a.old_code = v_raw
     or a.old_code = case
          when v_compact like 'WAMEREF%'
            then 'WA.ME-REF-' || substr(v_compact, 8)
          else '~none~'
        end
  limit 1;
  if v_alias is not null then
    return v_alias;
  end if;

  -- Canonical family: SAHBI-XXXXXX.
  if v_compact like 'SAHBI%' then
    v_compact := substr(v_compact, 6);
    if v_compact ~ '^[A-Z0-9]{6}$' then
      return 'SAHBI-' || v_compact;
    end if;
  end if;

  -- Anything else (WA.ME-REF-XXXXXX conversion ref, CONNECT:) is returned
  -- untouched: resolve_inviter never matches it.
  return v_raw;
end;
$$;

-- Invitations resolve from the invite tree (original path), never from a
-- completed father and never from a conversion code.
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
  if v_referral like 'WA.ME-REF-%' or v_referral like 'CONNECT:%' then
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

-- The invitation form mints SAHBI-XXXXXX (create_invitation_request already
-- calls sahbi_new_referral_code()).

alter table public.accounts
  alter column referral_code set default public.sahbi_new_referral_code();

comment on table public.invitation_requests is
  'Website invitation form: one row per person, with the minted SAHBI-XXXXXX father code. RLS enabled with no policies: service role only.';

-- ---------------------------------------------------------------------------
-- 5. invite_tree."Father_free": FREE | NOT
-- ---------------------------------------------------------------------------

alter table public.invite_tree
  add column if not exists "Father_free" text not null default 'FREE';

alter table public.invite_tree
  drop constraint if exists invite_tree_father_free_check;
alter table public.invite_tree
  add constraint invite_tree_father_free_check
  check ("Father_free" in ('FREE', 'NOT'));

comment on column public.invite_tree."Father_free" is
  'FREE = not linked to a real WhatsApp number; NOT = linked to a real, activated WhatsApp number.';

-- One place that flips a linked account's tree rows.
create or replace function public.invite_tree_mark_father_free(p_account_id uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.invite_tree t
  set "Father_free" = 'NOT', updated_at = now()
  where t.account_id = p_account_id
    and t."Father_free" <> 'NOT';
$$;

-- Any real WhatsApp identity link (link_whatsapp_to_account,
-- open_whatsapp_account, direct inserts) flips the account's rows to NOT.
create or replace function public.account_identity_father_free()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.account_id is not null then
    perform public.invite_tree_mark_father_free(new.account_id);
  end if;
  return new;
end;
$$;

drop trigger if exists account_identities_father_free on public.account_identities;
create trigger account_identities_father_free
  after insert or update of account_id on public.account_identities
  for each row execute function public.account_identity_father_free();

-- Precise backfill: only accounts with a real WhatsApp identity are NOT.
update public.invite_tree t
set "Father_free" = 'NOT', updated_at = now()
where exists (
  select 1 from public.account_identities i
  where i.account_id = t.account_id
    and i.phone is not null
    and btrim(i.phone) <> ''
);

-- ---------------------------------------------------------------------------
-- 6. Permissions
-- ---------------------------------------------------------------------------

revoke all on function public.sahbi_new_referral_code() from public;
revoke all on function public.sahbi_ref_normalize(text) from public;
revoke all on function public.invite_tree_mark_father_free(uuid) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.sahbi_new_referral_code() to service_role;
    grant execute on function public.sahbi_ref_normalize(text) to service_role;
    grant execute on function public.invite_tree_mark_father_free(uuid) to service_role;
    grant select, insert, update, delete on public.referral_code_aliases to service_role;
  end if;
end;
$$;
