-- 0027_payments.sql
--
-- Payment intents for plans (Pro / Studio Pro, monthly or yearly) and credit
-- packs, with an idempotent fulfilment RPC. The provider layer is pluggable:
-- the sandbox is opt-in with PAYMENT_PROVIDER=sandbox and a real gateway plugs
-- in later without changing this schema.
--
--  * payment_intents: one row per checkout, amount/credits snapshotted.
--  * accounts.plan_expires_at: subscription end; expire_plans() downgrades.
--  * complete_payment(): locks the intent, pays exactly once, then applies
--    the plan (with expiry) or the credits.
--
-- Same security model as 0001: RLS on, no policies, service role only.
-- Idempotent: review, then run in the Supabase SQL editor.

alter table public.accounts
  add column if not exists plan_expires_at timestamptz;

create table if not exists public.payment_intents (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  kind text not null check (kind in ('plan', 'pack')),
  plan text check (plan in ('pro', 'studio-pro')),
  period text check (period in ('monthly', 'yearly')),
  pack_id text references public.credit_packs (id) on delete set null,
  amount_tnd numeric(8, 2) not null check (amount_tnd > 0),
  credits int not null default 0 check (credits >= 0),
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed', 'cancelled')),
  provider text not null default 'sandbox',
  provider_ref text,
  -- Unguessable link token for the sandbox and the receipt pages.
  token text unique not null default encode(gen_random_bytes(24), 'hex'),
  metadata jsonb,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  constraint payment_intents_item_check check (
    (kind = 'plan' and plan is not null and period is not null and pack_id is null) or
    (kind = 'pack' and pack_id is not null and plan is null and period is null)
  )
);

create index if not exists payment_intents_account_id_created_at_idx
  on public.payment_intents (account_id, created_at desc);
create index if not exists payment_intents_status_idx
  on public.payment_intents (status, created_at desc);

alter table public.payment_intents enable row level security;

comment on table public.payment_intents is
  'Checkout intents for plans and credit packs. RLS enabled with no policies: service role only.';

-- Applies a paid intent exactly once. Safe to call from a webhook retry.
create or replace function public.complete_payment(
  p_intent_id uuid,
  p_provider_ref text default null,
  p_amount_tnd numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_intent public.payment_intents%rowtype;
  v_account public.accounts%rowtype;
  v_expiry timestamptz;
begin
  select * into v_intent
  from public.payment_intents
  where id = p_intent_id
  for update;

  if not found then
    raise exception 'Paiement introuvable.';
  end if;

  -- Idempotent: a retried webhook never pays twice.
  if v_intent.status = 'paid' then
    return jsonb_build_object(
      'status', 'paid',
      'alreadyPaid', true,
      'intentId', v_intent.id
    );
  end if;

  if v_intent.status <> 'pending' then
    raise exception 'Paiement % non payable (statut %).', v_intent.id, v_intent.status;
  end if;

  -- The provider-reported amount must match what the customer saw.
  if p_amount_tnd is not null and p_amount_tnd <> v_intent.amount_tnd then
    raise exception 'Montant reçu (%) différent du montant attendu (%).',
      p_amount_tnd, v_intent.amount_tnd;
  end if;

  select * into v_account
  from public.accounts
  where id = v_intent.account_id
  for update;

  if not found then
    raise exception 'Compte du paiement introuvable.';
  end if;

  update public.payment_intents
    set status = 'paid',
        paid_at = now(),
        provider_ref = coalesce(p_provider_ref, provider_ref)
    where id = v_intent.id;

  if v_intent.kind = 'plan' then
    v_expiry := greatest(coalesce(v_account.plan_expires_at, now()), now())
      + case when v_intent.period = 'yearly' then interval '1 year' else interval '1 month' end;
    update public.accounts
      set plan = v_intent.plan,
          plan_expires_at = v_expiry,
          updated_at = now()
      where id = v_account.id;
  else
    update public.accounts
      set credits = credits + v_intent.credits,
          updated_at = now()
      where id = v_account.id;
    insert into public.credit_entries (account_id, kind, label, amount)
      values (
        v_account.id,
        'topup',
        'Pack ' || coalesce(v_intent.pack_id, '') || ': +' || v_intent.credits || ' crédits',
        v_intent.credits
      );
  end if;

  return jsonb_build_object(
    'status', 'paid',
    'alreadyPaid', false,
    'intentId', v_intent.id,
    'kind', v_intent.kind,
    'plan', v_intent.plan,
    'period', v_intent.period,
    'credits', v_intent.credits,
    'planExpiresAt', v_expiry,
    'balance', (select credits from public.accounts where id = v_account.id)
  );
end;
$$;

-- Downgrades expired subscriptions (called by the jobs tick).
create or replace function public.expire_plans()
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count int;
begin
  update public.accounts
    set plan = 'free',
        plan_expires_at = null,
        updated_at = now()
    where plan <> 'free'
      and plan_expires_at is not null
      and plan_expires_at < now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.complete_payment(uuid, text, numeric) from public;
revoke all on function public.expire_plans() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.complete_payment(uuid, text, numeric) to service_role;
    grant execute on function public.expire_plans() to service_role;
  end if;
end;
$$;
