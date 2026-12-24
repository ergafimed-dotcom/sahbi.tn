-- Recurring reminders and routines: daily/weekly/every-N-days, several times
-- a day, and prayer times (computed offline per Tunisian city).
--
-- Each recurring task is one row here plus one durable `recurring_reminder`
-- job in `scheduled_jobs` for its next occurrence. The job loop chains the
-- next occurrence on every run, idempotent on `recurring:<task>:<runAt>`.
--
-- Idempotent: safe to re-run.

alter table public.scheduled_jobs drop constraint if exists scheduled_jobs_kind_check;
alter table public.scheduled_jobs
  add constraint scheduled_jobs_kind_check
  check (
    kind in (
      'morning_digest',
      'commitment_reminder',
      'overdue_follow_up',
      'background_task',
      'messages_retention',
      'follow_up',
      'recurring_reminder'
    )
  );

create table if not exists public.recurring_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  title text not null,
  rule jsonb not null,
  timezone text not null default 'Africa/Tunis',
  status text not null default 'active'
    check (status in ('active', 'paused', 'cancelled')),
  next_run_at timestamptz,
  last_run_at timestamptz,
  source text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists recurring_tasks_user_id_idx
  on public.recurring_tasks (user_id, status);
create index if not exists recurring_tasks_status_next_run_at_idx
  on public.recurring_tasks (status, next_run_at);

-- Service-role only, like every other table: RLS on, zero policies.
alter table public.recurring_tasks enable row level security;

comment on table public.recurring_tasks is
  'Recurring reminders/routines (rule jsonb: interval, daily, weekly, daily_times, prayer). RLS enabled with no policies: service role only.';
