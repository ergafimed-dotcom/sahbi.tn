-- External app links (Gmail/GitHub/…) with a one-time +35 bonus.
--
-- Foundation only: the provider OAuth pages land later. Until then the
-- WhatsApp bot answers link-status questions from this table, and the
-- bonus RPC below is the single path that can grant the +35.
-- RLS stays locked (no policies): only the server (service role)
-- reads or writes these rows.

-- Widen the credit ledger kinds with 'integration' (drop whatever
-- check constraint currently guards kind, then re-add the full list).
do $$
declare
  r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid = 'public.credit_entries'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%welcome%'
  loop
    execute format('alter table public.credit_entries drop constraint %I', r.conname);
  end loop;
end;
$$;

alter table public.credit_entries
  add constraint credit_entries_kind_check check (
    kind in ('welcome', 'add-account', 'referral', 'usage', 'integration', 'purchase')
  );

create table if not exists public.user_integrations (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  provider text not null check (provider in ('gmail', 'github', 'outlook', 'notion')),
  provider_subject text not null,
  status text not null default 'linked' check (status in ('linked', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, provider),
  unique (provider, provider_subject)
);

create index if not exists user_integrations_account_idx
  on public.user_integrations (account_id);

alter table public.user_integrations enable row level security;

-- Links a provider identity to an account and grants +35 exactly once
-- per (account, provider). Re-linking the same provider is a no-op.
create or replace function public.link_account_integration(
  p_code text,
  p_provider text,
  p_subject text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_account_id uuid;
  v_provider text := lower(btrim(coalesce(p_provider, '')));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_existing boolean;
begin
  if v_provider not in ('gmail', 'github', 'outlook', 'notion') or v_subject = '' then
    raise exception 'Intégration invalide.';
  end if;

  select c.account_id into v_account_id
  from public.account_codes c
  where c.code = public.sahbi_normalize_code(p_code);
  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  -- Same provider subject already bound to another account: refuse.
  if exists (
    select 1 from public.user_integrations
    where provider = v_provider
      and provider_subject = v_subject
      and account_id <> v_account_id
  ) then
    raise exception 'Ce compte externe est déjà lié à un autre compte.';
  end if;

  select exists (
    select 1 from public.user_integrations
    where account_id = v_account_id and provider = v_provider
  ) into v_existing;

  if not v_existing then
    insert into public.user_integrations (account_id, provider, provider_subject)
    values (v_account_id, v_provider, v_subject);

    insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account_id, 'integration', 'Intégration liée: +35 crédits', 35);
    update public.accounts
    set credits = credits + 35, updated_at = now()
    where id = v_account_id;
  end if;

  return public.account_summary(public.sahbi_normalize_code(p_code));
end;
$$;

revoke all on function public.link_account_integration(text, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.link_account_integration(text, text, text) to service_role;
  end if;
end;
$$;
