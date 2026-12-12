-- Hardening of the deletion flows (follow-up to 0018):
--   * one open deletion request per phone (no two cards with two codes)
--   * "delete my account" erases EVERY phone linked to the same account,
--     not just the one that started the request
-- Idempotent; safe to run once in the Supabase SQL editor.

-- 1) Keep only the newest open request per phone, then enforce it.
update public.deletion_requests d
set status = 'cancelled', cancelled_at = now()
where d.status in ('pending', 'confirmed')
  and exists (
    select 1
    from public.deletion_requests newer
    where newer.phone = d.phone
      and newer.status in ('pending', 'confirmed')
      and (newer.requested_at, newer.id) > (d.requested_at, d.id)
  );

create unique index if not exists deletion_requests_one_open_per_phone
  on public.deletion_requests (phone)
  where status in ('pending', 'confirmed');

-- 2) The eraser now covers sibling numbers of the same account.
create or replace function public.delete_account_data(
  p_user_id uuid,
  p_account_id uuid,
  p_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_result jsonb := '{}'::jsonb;
  v_count int;
  v_sibling record;
  v_prev int;
begin
  if p_user_id is null and p_account_id is null then
    raise exception 'delete_account_data: nothing to delete';
  end if;

  if p_phone is not null then
    delete from public.inbound_events where phone = p_phone;
    get diagnostics v_count = row_count;
    v_prev := coalesce((v_result->>'inbound_events')::int, 0);
    v_result := jsonb_set(v_result, '{inbound_events}', to_jsonb(v_prev + v_count));

    delete from public.waitlist_requests where phone = p_phone;
    get diagnostics v_count = row_count;
    v_prev := coalesce((v_result->>'waitlist_requests')::int, 0);
    v_result := jsonb_set(v_result, '{waitlist_requests}', to_jsonb(v_prev + v_count));
  end if;

  if p_account_id is not null then
    -- One account can own several WhatsApp numbers: erase all of them
    -- before the account row (and its identities) disappears.
    for v_sibling in
      select phone from public.account_identities where account_id = p_account_id
    loop
      delete from public.inbound_events where phone = v_sibling.phone;
      get diagnostics v_count = row_count;
      v_prev := coalesce((v_result->>'inbound_events')::int, 0);
      v_result := jsonb_set(v_result, '{inbound_events}', to_jsonb(v_prev + v_count));

      delete from public.waitlist_requests where phone = v_sibling.phone;
      get diagnostics v_count = row_count;
      v_prev := coalesce((v_result->>'waitlist_requests')::int, 0);
      v_result := jsonb_set(v_result, '{waitlist_requests}', to_jsonb(v_prev + v_count));

      delete from public.users where phone = v_sibling.phone;
      get diagnostics v_count = row_count;
      v_prev := coalesce((v_result->>'users')::int, 0);
      v_result := jsonb_set(v_result, '{users}', to_jsonb(v_prev + v_count));
    end loop;

    delete from public.invit_codes where account_id = p_account_id;
    get diagnostics v_count = row_count;
    v_result := jsonb_set(v_result, '{invit_codes}', to_jsonb(v_count));

    delete from public.accounts where id = p_account_id;
    get diagnostics v_count = row_count;
    v_result := jsonb_set(v_result, '{accounts}', to_jsonb(v_count));
  end if;

  if p_user_id is not null then
    delete from public.users where id = p_user_id;
    get diagnostics v_count = row_count;
    v_prev := coalesce((v_result->>'users')::int, 0);
    v_result := jsonb_set(v_result, '{users}', to_jsonb(v_prev + v_count));
  end if;

  return v_result;
end;
$$;

revoke all on function public.delete_account_data(uuid, uuid, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.delete_account_data(uuid, uuid, text) to service_role;
  end if;
end;
$$;
