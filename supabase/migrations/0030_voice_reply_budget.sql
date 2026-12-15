-- 0030_voice_reply_budget.sql
--
-- On-demand voice replies: 120 seconds per user, lifetime. Voice is never
-- automatic and never paid with credits; it has its own allowance. A reply is
-- cut into short clips (5/15/25 s max). The server reserves the estimated
-- duration before synthesis, then settles on the seconds actually produced:
--
--   * voice_budget_status -> current total/used/remaining
--   * voice_budget_claim  -> atomically reserves up to the remaining seconds
--   * voice_budget_settle -> refunds the unused part of a reservation
--
-- Security: service_role only. No RLS policy is defined on purpose; the
-- browser never reads or writes this table.
-- Idempotent: safe to run twice in the Supabase SQL editor.

create table if not exists public.voice_reply_budgets (
  user_id uuid primary key references public.users (id) on delete cascade,
  seconds_total int not null default 120 check (seconds_total >= 0),
  seconds_used numeric(7, 2) not null default 0 check (seconds_used >= 0),
  updated_at timestamptz not null default now()
);

comment on table public.voice_reply_budgets is
  'Voice-reply allowance per user: 120 s lifetime, charged on produced audio.';

alter table public.voice_reply_budgets enable row level security;

-- Current allowance. Creates the row on first read so the first claim is not
-- a special case.
create or replace function public.voice_budget_status(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_total int;
  v_used numeric;
begin
  if p_user_id is null then
    raise exception 'user_id requis';
  end if;

  insert into public.voice_reply_budgets (user_id)
    values (p_user_id)
    on conflict (user_id) do nothing;

  select seconds_total, seconds_used
    into v_total, v_used
    from public.voice_reply_budgets
    where user_id = p_user_id
    for update;

  return jsonb_build_object(
    'total_seconds', v_total,
    'used_seconds', v_used,
    'remaining_seconds', greatest(0, v_total - v_used)
  );
end;
$$;

-- Reserves up to p_seconds (never more than what is left) and returns the
-- grant plus the updated allowance.
create or replace function public.voice_budget_claim(p_user_id uuid, p_seconds numeric)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_total int;
  v_used numeric;
  v_remaining numeric;
  v_granted numeric;
  v_requested numeric := greatest(0, coalesce(p_seconds, 0));
begin
  if p_user_id is null then
    raise exception 'user_id requis';
  end if;

  insert into public.voice_reply_budgets (user_id)
    values (p_user_id)
    on conflict (user_id) do nothing;

  select seconds_total, seconds_used
    into v_total, v_used
    from public.voice_reply_budgets
    where user_id = p_user_id
    for update;

  v_remaining := greatest(0, v_total - v_used);
  v_granted := least(v_requested, v_remaining);

  if v_granted > 0 then
    update public.voice_reply_budgets
      set seconds_used = seconds_used + v_granted,
          updated_at = now()
      where user_id = p_user_id;
    v_used := v_used + v_granted;
  end if;

  return jsonb_build_object(
    'granted_seconds', v_granted,
    'total_seconds', v_total,
    'used_seconds', v_used,
    'remaining_seconds', greatest(0, v_total - v_used)
  );
end;
$$;

-- Settles a reservation: the unused seconds go back to the allowance.
-- p_actual is capped at p_reserved, so a late/overshooting clip can never
-- charge more than what was reserved.
create or replace function public.voice_budget_settle(
  p_user_id uuid,
  p_reserved numeric,
  p_actual numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_total int;
  v_used numeric;
  v_reserved numeric := greatest(0, coalesce(p_reserved, 0));
  v_actual numeric := greatest(0, coalesce(p_actual, 0));
  v_refund numeric;
begin
  if p_user_id is null then
    raise exception 'user_id requis';
  end if;

  insert into public.voice_reply_budgets (user_id)
    values (p_user_id)
    on conflict (user_id) do nothing;

  select seconds_total, seconds_used
    into v_total, v_used
    from public.voice_reply_budgets
    where user_id = p_user_id
    for update;

  v_actual := least(v_actual, v_reserved);
  v_refund := greatest(0, v_reserved - v_actual);

  if v_refund > 0 then
    update public.voice_reply_budgets
      set seconds_used = greatest(0, seconds_used - v_refund),
          updated_at = now()
      where user_id = p_user_id;
    v_used := greatest(0, v_used - v_refund);
  end if;

  return jsonb_build_object(
    'total_seconds', v_total,
    'used_seconds', v_used,
    'remaining_seconds', greatest(0, v_total - v_used)
  );
end;
$$;

revoke all on table public.voice_reply_budgets from public;
revoke all on function public.voice_budget_status(uuid) from public;
revoke all on function public.voice_budget_claim(uuid, numeric) from public;
revoke all on function public.voice_budget_settle(uuid, numeric, numeric) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update on table public.voice_reply_budgets to service_role;
    grant execute on function public.voice_budget_status(uuid) to service_role;
    grant execute on function public.voice_budget_claim(uuid, numeric) to service_role;
    grant execute on function public.voice_budget_settle(uuid, numeric, numeric) to service_role;
  end if;
end;
$$;
