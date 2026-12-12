-- Two distinct deletion flows, never merged by accident:
--   kind = 'account'  : full account deletion, reversible for 7 days
--   kind = 'messages' : message history only, the account stays
--
-- The actual erasing is done by SECURITY DEFINER RPCs below (service role
-- only), so a partial failure cannot leave half a user behind by accident.

create table if not exists public.deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users (id) on delete cascade,
  account_id uuid references public.accounts (id) on delete cascade,
  phone text not null,
  kind text not null default 'account' check (kind in ('account', 'messages')),
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'cancelled', 'completed')),
  code_hash text not null,
  attempts int not null default 0,
  requested_at timestamptz not null default now(),
  confirmed_at timestamptz,
  execute_after timestamptz,
  cancelled_at timestamptz,
  completed_at timestamptz
);

create index if not exists deletion_requests_phone_status_idx
  on public.deletion_requests (phone, status);
create index if not exists deletion_requests_status_execute_idx
  on public.deletion_requests (status, execute_after);

alter table public.deletion_requests enable row level security;

comment on table public.deletion_requests is
  'Pending/confirmed full-account or message-history deletions. RLS locked: service role only.';

-- Erases one whole account (credits, codes, identities, messages, memory,
-- jobs, integrations). Cascades do most of it; invit_codes is explicit
-- because its FK is ON DELETE SET NULL.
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
begin
  if p_user_id is null and p_account_id is null then
    raise exception 'delete_account_data: nothing to delete';
  end if;

  if p_phone is not null then
    delete from public.inbound_events where phone = p_phone;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('inbound_events', v_count);

    delete from public.waitlist_requests where phone = p_phone;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('waitlist_requests', v_count);
  end if;

  if p_account_id is not null then
    delete from public.invit_codes where account_id = p_account_id;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('invit_codes', v_count);

    delete from public.accounts where id = p_account_id;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('accounts', v_count);
  end if;

  if p_user_id is not null then
    delete from public.users where id = p_user_id;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('users', v_count);
  end if;

  return v_result;
end;
$$;

revoke all on function public.delete_account_data(uuid, uuid, text) from public;

-- Message history only: the account, credits, tasks and integrations stay.
create or replace function public.delete_message_history(
  p_user_id uuid,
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
begin
  if p_user_id is not null then
    delete from public.messages where user_id = p_user_id;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('messages', v_count);
  end if;
  if p_phone is not null then
    delete from public.inbound_events where phone = p_phone;
    get diagnostics v_count = row_count;
    v_result := v_result || jsonb_build_object('inbound_events', v_count);
  end if;
  return v_result;
end;
$$;

revoke all on function public.delete_message_history(uuid, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.delete_account_data(uuid, uuid, text) to service_role;
    grant execute on function public.delete_message_history(uuid, text) to service_role;
  end if;
end;
$$;
