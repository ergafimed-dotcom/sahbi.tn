-- Invit codes as platform referrals.
--
-- open_account_session (0008) only resolves a host referral against
-- accounts.referral_code. Codes minted by the mint-invit Edge Function
-- live in public.invit_codes instead, so a friend arriving with an invit
-- code got no host credit and no link. This migration keeps the 0008
-- function byte-for-byte identical except for one fallback in each
-- branch: when no account matches the referral code, resolve it against
-- invit_codes and credit that code's account (the chain root).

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
      if v_inviter is null then
        select i.account_id into v_inviter
        from public.invit_codes i
        where i.code = v_referral and i.account_id is not null
        limit 1;
      end if;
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
    if v_inviter is null then
      select i.account_id into v_inviter
      from public.invit_codes i
      where i.code = v_referral and i.account_id is not null
      limit 1;
    end if;

    if v_inviter is not null then
      perform public.record_pending_referral(v_inviter, v_account.id, v_referral);
      update public.accounts set referred_by = v_inviter where id = v_account.id;
    end if;
  end if;

  return public.account_summary(v_code);
end;
$$;

revoke all on function public.open_account_session(text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.open_account_session(text, text) to service_role;
  end if;
end;
$$;
