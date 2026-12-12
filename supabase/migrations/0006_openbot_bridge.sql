-- OpenBot bridge: WhatsApp identity, inbound idempotency and billing RPCs.
--
-- Same security model as 0001-0005: RLS enabled with no policies, the server
-- talks through the service-role key only, and the RPCs are executable by
-- service_role only. This migration is idempotent and is NOT applied
-- automatically: review it, then run it in the Supabase SQL editor.

create extension if not exists pgcrypto;

-- One WhatsApp identity per account. phone is the OpenBot sender id.
create table if not exists public.account_identities (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique,
  account_id uuid not null references public.accounts (id) on delete cascade,
  primary_code text not null references public.account_codes (code) on delete cascade,
  platform text not null default 'whatsapp',
  platform_user_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (platform, platform_user_id)
);

create index if not exists account_identities_account_id_idx
  on public.account_identities (account_id);

-- Inbound message claims: one row per OpenBot/WhatsApp message id.
create table if not exists public.inbound_events (
  id uuid primary key default gen_random_uuid(),
  event_id text not null unique,
  message_id text,
  phone text,
  trace_id text,
  status text not null default 'received'
    check (status in ('received', 'processing', 'done', 'failed', 'duplicate')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);

create unique index if not exists inbound_events_message_id_key
  on public.inbound_events (message_id)
  where message_id is not null;

create index if not exists inbound_events_phone_created_at_idx
  on public.inbound_events (phone, created_at desc);

alter table public.account_identities enable row level security;
alter table public.inbound_events enable row level security;

comment on table public.account_identities is
  'WhatsApp sender -> Sahbi account mapping. RLS enabled with no policies: service role only.';
comment on table public.inbound_events is
  'Idempotency ledger for inbound OpenBot/WhatsApp messages. Service role only.';

-- Links a WhatsApp number to an account via a CONNECT code or a short ref.
create or replace function public.link_whatsapp_to_account(
  p_phone text,
  p_connect_code_or_ref text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone text := btrim(coalesce(p_phone, ''));
  v_input text := btrim(coalesce(p_connect_code_or_ref, ''));
  v_ref text := upper(regexp_replace(btrim(coalesce(p_connect_code_or_ref, '')), '^REF[\s:_-]*', '', 'i'));
  v_code text;
  v_account_id uuid;
  v_summary jsonb;
  v_short text;
begin
  if length(regexp_replace(v_phone, '\D', '', 'g')) < 6 then
    raise exception 'Numéro de téléphone invalide.';
  end if;
  if v_input = '' then
    raise exception 'Code CONNECT ou ref requis.';
  end if;

  -- A 6-character ref (e.g. IF654C) resolves to its full session code through
  -- the canonical resolver. Note: 0004/0005 give short refs no expiry or
  -- consumed state (claim_short_code only records scans), so there is nothing
  -- else to validate here.
  if v_ref ~ '^[A-Z0-9]{6}$' then
    v_code := public.resolve_short_code(v_ref);
  end if;

  if v_code is null then
    if length(v_input) <= 8 and v_input !~* '^CONNECT:' then
      raise exception 'Référence inconnue.';
    end if;
    v_code := public.sahbi_normalize_code(v_input);
  end if;

  if v_code is null or length(v_code) < 12 then
    raise exception 'Code de session invalide.';
  end if;

  v_summary := public.open_account_session(v_code, null);

  select c.account_id into v_account_id from public.account_codes c where c.code = v_code;
  if v_account_id is null then
    raise exception 'Compte introuvable pour ce code.';
  end if;

  insert into public.account_identities
    (phone, account_id, primary_code, platform, platform_user_id)
  values
    (v_phone, v_account_id, v_code, 'whatsapp', v_phone)
  on conflict (phone) do update
    set account_id = excluded.account_id,
        primary_code = excluded.primary_code,
        platform = excluded.platform,
        platform_user_id = excluded.platform_user_id,
        updated_at = now();

  select c.short_code into v_short from public.account_codes c where c.code = v_code;

  return jsonb_build_object(
    'linked', true,
    'phone', v_phone,
    'accountId', v_account_id,
    'shortCode', v_short,
    'credits', (v_summary #>> '{account,credits}')::int
  );
end;
$$;

-- Charges one OpenBot turn, idempotent on the message id.
create or replace function public.consume_openbot_usage(
  p_phone text,
  p_tokens int,
  p_model text,
  p_agent_name text,
  p_message_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone text := btrim(coalesce(p_phone, ''));
  v_message_id text := nullif(btrim(coalesce(p_message_id, '')), '');
  v_event_id text;
  v_identity public.account_identities%rowtype;
  v_user_id uuid;
  v_summary jsonb;
  v_existing_status text;
  v_inserted uuid;
begin
  if v_phone = '' then
    raise exception 'Numéro requis.';
  end if;
  if p_tokens is null or p_tokens <= 0 then
    raise exception 'Tokens invalides.';
  end if;

  select * into v_identity from public.account_identities where phone = v_phone;
  if not found then
    raise exception 'Numéro non lié à un compte.';
  end if;

  if v_message_id is not null then
    v_event_id := 'wa:' || v_message_id;
    select status into v_existing_status
    from public.inbound_events where event_id = v_event_id;

    if v_existing_status in ('processing', 'done', 'duplicate') then
      return jsonb_build_object('duplicate', true, 'messageId', v_message_id);
    end if;

    if v_existing_status = 'failed' then
      update public.inbound_events
        set status = 'processing', processed_at = null
        where event_id = v_event_id;
    else
      insert into public.inbound_events (event_id, message_id, phone, status, payload)
      values (
        v_event_id,
        v_message_id,
        v_phone,
        'processing',
        jsonb_build_object('model', p_model, 'agent', p_agent_name, 'tokens', p_tokens)
      )
      on conflict (event_id) do nothing
      returning id into v_inserted;

      if v_inserted is null then
        return jsonb_build_object('duplicate', true, 'messageId', v_message_id);
      end if;
    end if;
  end if;

  insert into public.users (phone) values (v_phone)
  on conflict (phone) do update set updated_at = now()
  returning id into v_user_id;

  begin
    if v_message_id is not null then
      insert into public.messages (user_id, wa_message_id, role, content, model, trace_id)
      values (
        v_user_id,
        v_message_id,
        'assistant',
        'OpenBot usage: ' || p_tokens || ' tokens',
        nullif(btrim(coalesce(p_model, '')), ''),
        v_message_id
      );
    end if;

    v_summary := public.record_token_usage(
      v_identity.primary_code,
      p_tokens,
      coalesce(nullif(btrim(coalesce(p_agent_name, '')), ''), 'OpenBot')
        || ' / ' || coalesce(nullif(btrim(coalesce(p_model, '')), ''), 'model')
    );
  exception when others then
    if v_event_id is not null then
      update public.inbound_events
        set status = 'failed', processed_at = now()
        where event_id = v_event_id;
    end if;
    raise;
  end;

  if v_event_id is not null then
    update public.inbound_events
      set status = 'done', processed_at = now()
      where event_id = v_event_id;
  end if;

  return jsonb_build_object(
    'charged', true,
    'credits', (v_summary #>> '{account,credits}')::int,
    'tokens', p_tokens
  );
end;
$$;

revoke all on function public.link_whatsapp_to_account(text, text) from public;
revoke all on function public.consume_openbot_usage(text, int, text, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.link_whatsapp_to_account(text, text) to service_role;
    grant execute on function public.consume_openbot_usage(text, int, text, text, text) to service_role;
  end if;
end;
$$;
