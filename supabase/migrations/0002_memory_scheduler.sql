-- Sahbi (sahbi.tn) memory + scheduler schema.
--
-- Adds the trace id to the existing conversation log and the tables owned by
-- the memory layer (people graph, commitments, preferences, approvals) and by
-- the scheduler (durable jobs).
--
-- Security model (same as 0001): the application only talks to Postgres
-- through the Supabase service-role key from the server. RLS is enabled on
-- every new table and NO policies are created, so anon/authenticated keys can
-- neither read nor write. The service role bypasses RLS by design.
--
-- This migration is idempotent: every statement is safe to re-run.

-- Trace propagation: one id follows intake -> queue -> memory -> scheduler.
alter table public.messages add column if not exists trace_id text;

comment on column public.messages.trace_id is
  'Trace id propagated from the inbound event through agent, memory and scheduler.';

-- People graph: one row per person the user mentions (client, colleague, family...).
create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  display_name text not null,
  role text,
  preferences text[] not null default '{}',
  notes text[] not null default '{}',
  last_interaction_at timestamptz,
  open_items text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists people_user_id_idx on public.people (user_id);

-- Commitments / open loops: something the user owes, waits on, or wants a reminder for.
create table if not exists public.commitments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  title text not null,
  person_ref uuid references public.people (id) on delete set null,
  direction text not null
    check (direction in ('i_owe', 'waiting_on_them', 'reminder')),
  due_at timestamptz,
  status text not null default 'open'
    check (status in ('open', 'waiting', 'snoozed', 'completed', 'cancelled')),
  source_context text not null,
  snoozed_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Digest and overdue scans filter by user + active status and sort by due date.
create index if not exists commitments_user_id_status_due_at_idx
  on public.commitments (user_id, status, due_at);

create index if not exists commitments_person_ref_idx on public.commitments (person_ref);

-- User preferences: free-form key/value rules (quiet_hours, tone, language...).
create table if not exists public.preferences (
  user_id uuid not null references public.users (id) on delete cascade,
  key text not null,
  value text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- Human-in-the-loop approvals for external, financial or social actions.
create table if not exists public.action_approvals (
  approval_id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  action_type text not null
    check (action_type in ('send_message', 'schedule_event', 'make_payment', 'external_api', 'social_post')),
  preview_summary text not null,
  expires_at timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'expired')),
  action_payload jsonb,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

-- findPending filters by user + status; expire() scans pending rows by expiry.
create index if not exists action_approvals_user_id_status_idx
  on public.action_approvals (user_id, status);
create index if not exists action_approvals_status_expires_at_idx
  on public.action_approvals (status, expires_at);

-- Durable scheduler jobs: digests, reminders, overdue follow-ups.
create table if not exists public.scheduled_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  kind text not null
    check (kind in ('morning_digest', 'commitment_reminder', 'overdue_follow_up')),
  run_at timestamptz not null,
  idempotency_key text not null unique,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'running', 'done', 'failed', 'cancelled')),
  attempts int not null default 0,
  last_error text,
  last_trace_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The worker claims due jobs: where status = 'pending' and run_at <= now().
create index if not exists scheduled_jobs_status_run_at_idx
  on public.scheduled_jobs (status, run_at);
create index if not exists scheduled_jobs_user_id_idx on public.scheduled_jobs (user_id);

-- Service-role only: RLS enabled and zero policies on every new table.
alter table public.people enable row level security;
alter table public.commitments enable row level security;
alter table public.preferences enable row level security;
alter table public.action_approvals enable row level security;
alter table public.scheduled_jobs enable row level security;

comment on table public.people is
  'People graph per user. RLS enabled with no policies: service role only.';
comment on table public.commitments is
  'Commitments / open loops per user. RLS enabled with no policies: service role only.';
comment on table public.preferences is
  'Per-user preferences (quiet_hours, tone...). RLS enabled with no policies: service role only.';
comment on table public.action_approvals is
  'Human-in-the-loop action approvals. RLS enabled with no policies: service role only.';
comment on table public.scheduled_jobs is
  'Durable scheduler jobs. RLS enabled with no policies: service role only.';
