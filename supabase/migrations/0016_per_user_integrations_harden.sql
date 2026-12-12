-- Per-user external integrations, hardened (0016).
--
-- Audit 2026-12-10 (live project compared against both local folders):
--   * composio_sessions (0015) existed only in the original folder and was
--     never applied to the live database, while src/lib/composio/sessions.ts
--     already writes to it. Recreated here idempotently so applying this
--     single file fixes the live gap.
--   * user_integrations only allowed gmail/github/outlook/notion. Canva is
--     now a per-user Composio connection like the others (the old single-row
--     global Canva OAuth tables canva_tokens / canva_oauth_pending were
--     referenced by code but created by no migration; the global flow is
--     retired, so those tables are intentionally NOT created here).
--   * The +35 bonus RPC is widened to the curated provider list below.
--     link_account_integration stays the single grant path (server only).
-- RLS stays locked (no policies): only the service role reads or writes.

create table if not exists public.composio_sessions (
  user_id uuid primary key references public.users (id) on delete cascade,
  session_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.composio_sessions enable row level security;

comment on table public.composio_sessions is
  'Composio session per Sahbi user (identity isolation). Service role only.';

-- Widen credit ledger kinds with 'integration' if 0013 was never applied here.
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

-- Widen the integration provider list (adds canva, slack, google_calendar,
-- google_drive to the original four).
do $$
declare
  r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid = 'public.user_integrations'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%gmail%'
  loop
    execute format('alter table public.user_integrations drop constraint %I', r.conname);
  end loop;
end;
$$;

alter table public.user_integrations
  add constraint user_integrations_provider_check check (
    provider in (
      'gmail', 'github', 'outlook', 'notion',
      'canva', 'slack', 'google_calendar', 'google_drive'
    )
  );

-- Same grant path as 0013, widened provider list. Idempotent per
-- (account, provider): re-linking grants nothing twice.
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
  if v_provider not in (
       'gmail', 'github', 'outlook', 'notion',
       'canva', 'slack', 'google_calendar', 'google_drive'
     )
     or v_subject = '' then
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
