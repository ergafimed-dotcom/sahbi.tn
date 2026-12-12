-- Composio per-user sessions.
--
-- One Composio session per Sahbi user: every tool call runs as that user's
-- own connected accounts, never the owner's. Service role only.

create table if not exists public.composio_sessions (
  user_id uuid primary key references public.users (id) on delete cascade,
  session_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.composio_sessions enable row level security;

comment on table public.composio_sessions is
  'Composio session per Sahbi user (identity isolation). Service role only.';
