-- Follow-up on long tasks: the durable job loop also carries check-ins.
--
-- One `follow_up` job per check-in cycle, keyed `followup:<target>:<cycle>`
-- (idempotency_key), so a retried job never doubles a message. The queue only
-- writes one when SAHBI_FOLLOWUP_TICK_MINUTES says a real tick can honour it.
--
-- Constraint name verified against 0021_action_logs.sql and
-- combined_migrations.sql: public.scheduled_jobs_kind_check.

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
      'follow_up'
    )
  );
