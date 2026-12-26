-- 0041_whatsapp_outbound_guard.sql
--
-- Central safety ledger for every outbound WhatsApp Cloud API message.
--
--  * `whatsapp_outbound_attempts` records each real send attempt (recipient,
--    category, status, reason, timestamp, Meta message id, charged credits).
--  * `dedupe_key` has a unique partial index: a Webhook retry can never send
--    the same reply twice.
--  * `wa_message_id` (the Meta id returned after a successful send) also has a
--    unique partial index.
--  * `reserve_whatsapp_outbound()` is one atomic RPC that enforces the daily
--    global cap, the per-user daily cap, a valid linked account and the credit
--    balance, then debits the credits before anything leaves the server.
--  * `settle_whatsapp_outbound()` marks a reservation sent/failed and refunds
--    the credits when Meta rejected the send.
--
-- Same security model as 0001: RLS enabled with no policies, service role only.
-- Idempotent: safe to re-run.

create table if not exists public.whatsapp_outbound_attempts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  day date not null default ((now() at time zone 'Africa/Tunis')::date),
  phone text not null,
  category text not null,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'failed', 'blocked')),
  reason text,
  dedupe_key text,
  wa_message_id text,
  account_id uuid references public.accounts (id) on delete set null,
  credits_charged int not null default 0 check (credits_charged >= 0)
);

create unique index if not exists whatsapp_outbound_attempts_dedupe_key_idx
  on public.whatsapp_outbound_attempts (dedupe_key)
  where dedupe_key is not null and status <> 'blocked';

create unique index if not exists whatsapp_outbound_attempts_wa_message_id_idx
  on public.whatsapp_outbound_attempts (wa_message_id)
  where wa_message_id is not null;

create index if not exists whatsapp_outbound_attempts_day_status_idx
  on public.whatsapp_outbound_attempts (day, status);

create index if not exists whatsapp_outbound_attempts_phone_day_idx
  on public.whatsapp_outbound_attempts (phone, day, status);

create index if not exists whatsapp_outbound_attempts_created_at_idx
  on public.whatsapp_outbound_attempts (created_at desc);

alter table public.whatsapp_outbound_attempts enable row level security;

comment on table public.whatsapp_outbound_attempts is
  'Every WhatsApp outbound attempt (pending/sent/failed/blocked) with recipient, category, reason and charged credits. RLS enabled with no policies: service role only.';

create or replace function public.reserve_whatsapp_outbound(
  p_phone text,
  p_category text,
  p_dedupe_key text default null,
  p_daily_cap int default 0,
  p_user_daily_cap int default 0,
  p_credit_cost int default 1,
  p_require_credits boolean default true,
  p_enabled boolean default true,
  p_force_block_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_day date := (now() at time zone 'Africa/Tunis')::date;
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_category text := coalesce(nullif(btrim(coalesce(p_category, '')), ''), 'reply');
  v_dedupe text := nullif(btrim(coalesce(p_dedupe_key, '')), '');
  v_charge_cost int := greatest(coalesce(p_credit_cost, 0), 0);
  v_global_count int;
  v_user_count int;
  v_account_id uuid;
  v_credits int;
  v_charged int := 0;
  v_attempt_id uuid;
  v_reason text;
begin
  -- Fail-safe: a disabled gateway or an explicit JS-side block is logged.
  if p_enabled is not true then
    v_reason := coalesce(nullif(btrim(coalesce(p_force_block_reason, '')), ''), 'outbound_disabled');
    insert into public.whatsapp_outbound_attempts (day, phone, category, status, reason)
    values (v_day, coalesce(v_phone, ''), v_category, 'blocked', v_reason);
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;

  if v_phone is null then
    insert into public.whatsapp_outbound_attempts (day, phone, category, status, reason)
    values (v_day, '', v_category, 'blocked', 'invalid_recipient');
    return jsonb_build_object('ok', false, 'reason', 'invalid_recipient');
  end if;

  if p_force_block_reason is not null and btrim(p_force_block_reason) <> '' then
    v_reason := btrim(p_force_block_reason);
    insert into public.whatsapp_outbound_attempts (day, phone, category, status, reason)
    values (v_day, v_phone, v_category, 'blocked', v_reason);
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;

  -- One reservation at a time per Tunis day keeps both caps race-free.
  perform pg_advisory_xact_lock(hashtext('whatsapp_outbound:' || v_day::text));

  if v_dedupe is not null then
    perform 1 from public.whatsapp_outbound_attempts
      where dedupe_key = v_dedupe
        and status <> 'blocked'
      limit 1;
    if found then
      insert into public.whatsapp_outbound_attempts (day, phone, category, status, reason)
      values (v_day, v_phone, v_category, 'blocked', 'duplicate');
      return jsonb_build_object('ok', false, 'reason', 'duplicate');
    end if;
  end if;

  select count(*) into v_global_count
    from public.whatsapp_outbound_attempts
    where day = v_day
      and status in ('pending', 'sent', 'failed');
  if p_daily_cap is not null and v_global_count >= p_daily_cap then
    insert into public.whatsapp_outbound_attempts (day, phone, category, status, reason)
    values (v_day, v_phone, v_category, 'blocked', 'daily_cap');
    return jsonb_build_object('ok', false, 'reason', 'daily_cap');
  end if;

  select count(*) into v_user_count
    from public.whatsapp_outbound_attempts
    where day = v_day
      and phone = v_phone
      and status in ('pending', 'sent', 'failed');
  if p_user_daily_cap is not null and v_user_count >= p_user_daily_cap then
    insert into public.whatsapp_outbound_attempts (day, phone, category, status, reason)
    values (v_day, v_phone, v_category, 'blocked', 'user_daily_cap');
    return jsonb_build_object('ok', false, 'reason', 'user_daily_cap');
  end if;

  select ai.account_id into v_account_id
    from public.account_identities ai
    where ai.phone = v_phone
    limit 1;

  if p_require_credits is true then
    if v_account_id is null then
      insert into public.whatsapp_outbound_attempts (day, phone, category, status, reason)
      values (v_day, v_phone, v_category, 'blocked', 'session_invalid');
      return jsonb_build_object('ok', false, 'reason', 'session_invalid');
    end if;

    select a.credits into v_credits
      from public.accounts a
      where a.id = v_account_id
      for update;
    if not found then
      insert into public.whatsapp_outbound_attempts (day, phone, category, status, reason)
      values (v_day, v_phone, v_category, 'blocked', 'session_invalid');
      return jsonb_build_object('ok', false, 'reason', 'session_invalid');
    end if;

    if v_credits <= 0 then
      insert into public.whatsapp_outbound_attempts (day, phone, category, status, reason)
      values (v_day, v_phone, v_category, 'blocked', 'no_credits');
      return jsonb_build_object('ok', false, 'reason', 'no_credits');
    end if;

    if v_charge_cost > 0 then
      if v_credits < v_charge_cost then
        insert into public.whatsapp_outbound_attempts (day, phone, category, status, reason)
        values (v_day, v_phone, v_category, 'blocked', 'no_credits');
        return jsonb_build_object('ok', false, 'reason', 'no_credits');
      end if;
      update public.accounts
        set credits = credits - v_charge_cost,
            messages = messages + 1,
            updated_at = now()
        where id = v_account_id;
      insert into public.credit_entries (account_id, kind, label, amount)
        values (v_account_id, 'usage', 'WhatsApp outgoing: ' || v_category, -v_charge_cost);
      v_charged := v_charge_cost;
    else
      update public.accounts
        set messages = messages + 1,
            updated_at = now()
        where id = v_account_id;
    end if;
  end if;

  begin
    insert into public.whatsapp_outbound_attempts
      (day, phone, category, status, dedupe_key, account_id, credits_charged)
    values
      (v_day, v_phone, v_category, 'pending', v_dedupe, v_account_id, v_charged)
    returning id into v_attempt_id;
  exception when unique_violation then
    -- Concurrent retry with the same dedupe key: refund the debit above.
    if v_charged > 0 and v_account_id is not null then
      update public.accounts
        set credits = credits + v_charged,
            updated_at = now()
        where id = v_account_id;
      insert into public.credit_entries (account_id, kind, label, amount)
        values (v_account_id, 'bonus', 'Remboursement WhatsApp: doublon', v_charged);
    end if;
    insert into public.whatsapp_outbound_attempts (day, phone, category, status, reason)
    values (v_day, v_phone, v_category, 'blocked', 'duplicate');
    return jsonb_build_object('ok', false, 'reason', 'duplicate');
  end;

  return jsonb_build_object(
    'ok', true,
    'attempt_id', v_attempt_id,
    'credits_charged', v_charged
  );
end;
$$;

create or replace function public.settle_whatsapp_outbound(
  p_attempt_id uuid,
  p_status text,
  p_wa_message_id text default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.whatsapp_outbound_attempts%rowtype;
begin
  if p_status not in ('sent', 'failed') then
    raise exception 'Statut de settlement invalide.';
  end if;

  select * into v_row
    from public.whatsapp_outbound_attempts
    where id = p_attempt_id
    for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_row.status <> 'pending' then
    return jsonb_build_object('ok', true, 'status', v_row.status);
  end if;

  if p_status = 'sent' then
    update public.whatsapp_outbound_attempts
      set status = 'sent',
          wa_message_id = coalesce(nullif(btrim(coalesce(p_wa_message_id, '')), ''), wa_message_id),
          updated_at = now()
      where id = p_attempt_id;
    return jsonb_build_object('ok', true, 'status', 'sent');
  end if;

  update public.whatsapp_outbound_attempts
    set status = 'failed',
        reason = coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'send_failed'),
        updated_at = now()
    where id = p_attempt_id;

  -- Meta rejected the call: give the reserved credits back.
  if v_row.credits_charged > 0 and v_row.account_id is not null then
    update public.accounts
      set credits = credits + v_row.credits_charged,
          updated_at = now()
      where id = v_row.account_id;
    insert into public.credit_entries (account_id, kind, label, amount)
      values (
        v_row.account_id,
        'bonus',
        'Remboursement WhatsApp: envoi échoué',
        v_row.credits_charged
      );
  end if;

  return jsonb_build_object('ok', true, 'status', 'failed');
end;
$$;

revoke all on function public.reserve_whatsapp_outbound(text, text, text, int, int, int, boolean, boolean, text) from public;
revoke all on function public.settle_whatsapp_outbound(uuid, text, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.reserve_whatsapp_outbound(text, text, text, int, int, int, boolean, boolean, text) to service_role;
    grant execute on function public.settle_whatsapp_outbound(uuid, text, text, text) to service_role;
  end if;
end;
$$;
