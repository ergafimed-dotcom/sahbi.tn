-- 0021_action_logs.sql
--
-- Deterministic action ledger: ONE row per real action the server executed
-- (email sent, page published, task created, app connected...). It is the
-- single source of truth the brain reads before answering, so it can never
-- deny or invent an action: pending/accepted states live in action_approvals,
-- completed/failed states live here.
--
-- The unified brain also uses scheduled_jobs for background work: extend the
-- allowed kinds without recreating the table.

create table if not exists public.action_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  -- Short machine kind: email, page, task, app_connect, app_execute, search...
  kind text not null,
  status text not null default 'completed'
    check (status in ('pending', 'completed', 'failed', 'cancelled')),
  -- Human-readable one-liner injected into the next turn's context.
  summary text not null,
  -- Tool or deterministic flow that performed it (audit trail).
  tool text,
  payload jsonb,
  result jsonb,
  error text,
  approval_id uuid references public.action_approvals (approval_id) on delete set null,
  trace_id text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- Every context build reads the last N actions of ONE user: this index is the
-- hot path (and mirrors messages_user_id_created_at_idx).
create index if not exists action_logs_user_id_created_at_idx
  on public.action_logs (user_id, created_at desc);

-- Pending rows are swept by idempotency/cleanup jobs.
create index if not exists action_logs_status_created_at_idx
  on public.action_logs (status, created_at);

-- Service-role only, like every other table: RLS on, no policies.
alter table public.action_logs enable row level security;

comment on table public.action_logs is
  'Real server-executed actions, read back into the model context. RLS enabled with no policies: service role only.';

-- Background queue: the unified brain returns immediately and hands heavy
-- work (page build/publish, deep research) to the durable job loop.
alter table public.scheduled_jobs drop constraint if exists scheduled_jobs_kind_check;
alter table public.scheduled_jobs
  add constraint scheduled_jobs_kind_check
  check (
    kind in (
      'morning_digest',
      'commitment_reminder',
      'overdue_follow_up',
      'background_task',
      'messages_retention'
    )
  );
