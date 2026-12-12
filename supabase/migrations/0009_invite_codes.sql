-- Invitation codes minted from the soon page (SAHBI-XXXXXX, same format as
-- accounts.referral_code). One row per minted code, linked back to the
-- platform account it was minted from. RLS stays locked (no policies):
-- only the mint-invit Edge Function talks to this table, through the
-- service-role key that lives inside Supabase, never in the browser.

create table if not exists public.invit_codes (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  parent_code text not null,
  account_id uuid references public.accounts (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists invit_codes_account_id_idx
  on public.invit_codes (account_id);

alter table public.invit_codes enable row level security;
