-- Unify website invitation codes with the account that owns them.
--
-- A code minted by the /inviter form lives in invitation_requests and is
-- linked to the account when the owner's WhatsApp identity appears. Until
-- now the account kept its own random accounts.referral_code, so one
-- person had two codes (the form code rejected by the WhatsApp bot before
-- 0034's resolver fix, and the account code shown on /compte), and
-- invite_tree held two rows for the same account.
--
-- This migration:
--   1. Normalises 8-digit local Tunisian WhatsApp numbers stored without
--      the +216 prefix (e.g. +29747775 -> +21629747775) when safe.
--   2. Adds unify_invitation_code(account_id): renames the account's
--      referral_code to the invitation code, keeps one invite_tree row,
--      preserves parent_code/children_count, and moves referral_rewards /
--      invit_codes references from the old auto code.
--   3. Updates the account_identities trigger to call it whenever a form
--      row gets linked to an account.
--   4. Backfills every already-linked invitation request.
--
-- Idempotent. Review, then run in the Supabase SQL editor.

-- ---------------------------------------------------------------------------
-- 1. Normalise local Tunisian numbers stored as "+" + 8 digits
-- ---------------------------------------------------------------------------

update public.invitation_requests r
set whatsapp = '+216' || substr(r.whatsapp, 2),
    updated_at = now()
where r.whatsapp ~ '^\+[0-9]{8}$'
  and not exists (
    select 1
    from public.invitation_requests o
    where o.id <> r.id
      and o.whatsapp = '+216' || substr(r.whatsapp, 2)
  );

-- ---------------------------------------------------------------------------
-- 2. Account <-> invitation code unification
-- ---------------------------------------------------------------------------

create or replace function public.unify_invitation_code(p_account_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req public.invitation_requests%rowtype;
  v_code text;
  v_old text;
  v_parent text;
  v_children int;
  v_father_new boolean;
  v_max int := public.bot_config_int('weights.max_children_per_code', 4);
begin
  if p_account_id is null then
    return;
  end if;

  select * into v_req
  from public.invitation_requests
  where account_id = p_account_id
  order by created_at asc
  limit 1;
  if not found then
    return;
  end if;

  v_code := upper(btrim(v_req.invite_code));
  if v_code = '' then
    return;
  end if;

  -- The invitation code is already the account code: just make sure the
  -- tree row points at the account.
  update public.invite_tree
  set account_id = coalesce(account_id, p_account_id),
      updated_at = now()
  where code = v_code
    and account_id is null;

  select upper(btrim(a.referral_code)) into v_old
  from public.accounts a
  where a.id = p_account_id
  for update;

  if v_old is null or v_old = '' or v_old = v_code then
    return;
  end if;

  -- Never steal a code that already belongs to another account or was
  -- minted as a child code.
  if exists (
    select 1 from public.accounts a
    where a.referral_code = v_code and a.id <> p_account_id
  ) or exists (
    select 1 from public.invit_codes i where i.code = v_code
  ) then
    return;
  end if;

  -- Preserve the old row's link to its father and its counters.
  select t.parent_code, t.children_count, t.code_father_new
    into v_parent, v_children, v_father_new
  from public.invite_tree t
  where t.code = v_old;

  -- Move every reference from the auto-generated code to the invitation code.
  update public.referral_rewards
  set referral_code = v_code
  where upper(btrim(referral_code)) = v_old;

  if not exists (select 1 from public.invit_codes where parent_code = v_code) then
    update public.invit_codes set parent_code = v_code where parent_code = v_old;
  end if;

  update public.invite_tree
  set parent_code = v_code,
      updated_at = now()
  where parent_code = v_old
    and code <> v_code;

  insert into public.invite_tree
    (code, account_id, parent_code, origin, children_count, code_father_new)
  values
    (v_code, p_account_id, v_parent, 'user',
     coalesce(v_children, 0), coalesce(v_father_new, true))
  on conflict (code) do update
    set account_id = p_account_id,
        parent_code = coalesce(public.invite_tree.parent_code, excluded.parent_code),
        origin = 'user',
        children_count = public.invite_tree.children_count + excluded.children_count,
        code_father_new =
          (public.invite_tree.children_count + excluded.children_count) < v_max,
        updated_at = now();

  delete from public.invite_tree where code = v_old;

  update public.accounts
  set referral_code = v_code,
      updated_at = now()
  where id = p_account_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Link trigger calls the unification
-- ---------------------------------------------------------------------------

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

  perform public.unify_invitation_code(new.account_id);
  return new;
end;
$$;

drop trigger if exists account_identities_link_invitation on public.account_identities;
create trigger account_identities_link_invitation
  after insert or update of account_id on public.account_identities
  for each row execute function public.link_invitation_request_account();

-- ---------------------------------------------------------------------------
-- 4. Backfill already-linked invitation requests
-- ---------------------------------------------------------------------------

do $$
declare
  v_account uuid;
begin
  for v_account in
    select distinct account_id
    from public.invitation_requests
    where account_id is not null
  loop
    perform public.unify_invitation_code(v_account);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Permissions
-- ---------------------------------------------------------------------------

revoke all on function public.unify_invitation_code(uuid) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.unify_invitation_code(uuid) to service_role;
  end if;
end;
$$;
