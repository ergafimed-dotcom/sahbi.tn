-- Public waitlist for the soon page ("Je n'ai pas de code").
-- One row per WhatsApp phone number. The static site writes only through
-- the waitlist-request Edge Function (service role inside Supabase);
-- this table stays RLS-locked with no public policies.

create table if not exists public.waitlist_requests (
  id uuid primary key default gen_random_uuid(),
  phone text unique not null,
  email text,
  usage_type text not null check (
    usage_type in ('personnel', 'professionnel', 'equipe', 'autre')
  ),
  status text not null default 'pending' check (
    status in ('pending', 'invited', 'approved', 'rejected')
  ),
  source text not null default 'website',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists waitlist_requests_status_idx
  on public.waitlist_requests (status, created_at);

alter table public.waitlist_requests enable row level security;
