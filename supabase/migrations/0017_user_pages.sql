-- Index of pages published for each user on the Cloudflare pages worker.
--
-- The page itself lives in Cloudflare KV (served at SAHBI_PAGES_BASE_URL);
-- this table only lists the user's projects so the private dashboard can
-- show them and the owner can find them again. RLS stays locked (no
-- policies): service role only.

create table if not exists public.user_pages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  slug text not null unique,
  kind text not null default 'page' check (kind in ('page', 'dashboard')),
  title text not null default 'Sahbi page',
  url text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists user_pages_user_id_created_at_idx
  on public.user_pages (user_id, created_at desc);

alter table public.user_pages enable row level security;

comment on table public.user_pages is
  'Pages published to the Cloudflare worker per user (links + titles). Service role only; content lives in KV.';
