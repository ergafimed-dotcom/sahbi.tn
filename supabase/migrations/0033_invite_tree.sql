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
