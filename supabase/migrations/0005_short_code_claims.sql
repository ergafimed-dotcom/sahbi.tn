-- QR claims: scanning the QR hits /r/<ref> on our site, which records the
-- claim then redirects to WhatsApp. This is the bridge between the QR and the
-- Supabase session.

alter table public.account_codes
  add column if not exists claimed_at timestamptz,
  add column if not exists claim_count int not null default 0;

create or replace function public.claim_short_code(p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text;
  v_claimed timestamptz;
  v_count int;
begin
  update public.account_codes
    set claimed_at = now(), claim_count = claim_count + 1
    where short_code = upper(btrim(p_ref))
    returning code, claimed_at, claim_count into v_code, v_claimed, v_count;

  if v_code is null then
    return null;
  end if;

  return jsonb_build_object(
    'code', v_code,
    'claimedAt', v_claimed,
    'claimCount', v_count
  );
end;
$$;

revoke all on function public.claim_short_code(text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.claim_short_code(text) to service_role;
  end if;
end;
$$;
