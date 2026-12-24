-- Email accounts and WhatsApp accounts: separate privileges.
--
-- An account opened with an email address (6-digit code) gets the 200
-- welcome credits and nothing more for free: it does not host the 4 child
-- slots and earns no +25 referral credits. Extra credits come from a
-- purchase/top-up, or from linking a real WhatsApp number and then following
-- the normal referral rules.
--
-- What this migration does:
--   1. sahbi_account_has_whatsapp(account): true when a real WhatsApp identity
--      is linked to the account.
--   2. record_pending_referral(): refuses to host a child for an account
--      without a WhatsApp identity (no slot taken, no pending reward).
--   3. qualify_referral_rewards(): a pending reward whose host never linked
--      WhatsApp is capped instead of paid.
--   4. Caps the pending rewards that already exist in that situation.
--
-- Idempotent. Review, then run in the Supabase SQL editor.

-- ---------------------------------------------------------------------------
-- 1. Does this account own a real WhatsApp identity?
-- ---------------------------------------------------------------------------

create or replace function public.sahbi_account_has_whatsapp(p_account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.account_identities i
    where i.account_id = p_account_id
      and i.phone is not null
      and btrim(i.phone) <> ''
  );
$$;

-- ---------------------------------------------------------------------------
-- 2. Hosting a child needs a WhatsApp identity (0033 body + gate)
-- ---------------------------------------------------------------------------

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

  -- Email-only account: the 4 child slots and the +25 rewards are not free
  -- perks of the email activation. Linking a real WhatsApp number unlocks them.
  if not public.sahbi_account_has_whatsapp(p_host_account_id) then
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

-- ---------------------------------------------------------------------------
-- 3. Never pay a referral reward to an email-only host (0022 body + gate)
-- ---------------------------------------------------------------------------

create or replace function public.qualify_referral_rewards(p_referred_account_id uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row record;
  v_count int := 0;
  v_paid int;
  v_max int := public.bot_config_int('weights.max_referral_rewards', 4);
begin
  for v_row in
    select id, host_account_id, amount
    from public.referral_rewards
    where referred_account_id = p_referred_account_id
      and status = 'pending'
    for update
  loop
    -- The host never linked WhatsApp: no free referral credits for it.
    if not public.sahbi_account_has_whatsapp(v_row.host_account_id) then
      update public.referral_rewards
        set status = 'capped'
        where id = v_row.id and status = 'pending';
      continue;
    end if;

    select count(*) into v_paid
    from public.referral_rewards
    where host_account_id = v_row.host_account_id
      and status = 'qualified';

    if v_paid >= v_max then
      update public.referral_rewards
        set status = 'capped'
        where id = v_row.id and status = 'pending';
      continue;
    end if;

    update public.referral_rewards
      set status = 'qualified', qualified_at = now()
      where id = v_row.id and status = 'pending';

    if found then
      update public.accounts
        set credits = credits + v_row.amount, updated_at = now()
        where id = v_row.host_account_id;
      insert into public.credit_entries (account_id, kind, label, amount)
        values (
          v_row.host_account_id,
          'referral',
          'Ami hébergé: +' || v_row.amount || ' crédits',
          v_row.amount
        );
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Apply the rule to the rewards already pending
-- ---------------------------------------------------------------------------

update public.referral_rewards r
set status = 'capped'
where r.status = 'pending'
  and not public.sahbi_account_has_whatsapp(r.host_account_id);

-- ---------------------------------------------------------------------------
-- 5. Permissions
-- ---------------------------------------------------------------------------

revoke all on function public.sahbi_account_has_whatsapp(uuid) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.sahbi_account_has_whatsapp(uuid) to service_role;
  end if;
end;
$$;
