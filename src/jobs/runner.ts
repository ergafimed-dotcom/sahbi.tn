/** Durable job loop: claim due jobs, execute, mark done/failed. */

import { newTraceId } from "@/lib/contracts/trace";

export interface DueJob {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  attempts: number;
  /** Scheduled occurrence instant, when the store provides it. */
  runAt?: string;
}

/** Outcome metadata an executor can return for the job row. */
export interface JobExecutionResult {
  /** Trace id of this execution, stored in scheduled_jobs.last_trace_id. */
  traceId?: string;
  /** Primary Meta message id the job sent, stored in the job payload. */
  waMessageId?: string;
}

export interface JobStore {
  /** Atomically claims pending jobs whose run_at is due. */
  claimDue(nowIso: string, limit: number): Promise<DueJob[]>;
  markDone(id: string, result?: JobExecutionResult): Promise<void>;
  markFailed(id: string, error: string): Promise<void>;
  /** Puts a failed job back in the queue for a later attempt. */
  reschedule?(id: string, error: string, runAt: string): Promise<void>;
}

export interface JobExecutor {
  execute(job: DueJob): Promise<JobExecutionResult | void>;
}

/** Trace id of a job execution: payload trace when present, else a fresh id. */
export function jobTraceId(job: DueJob): string {
  const fromPayload =
    typeof job.payload.trace_id === "string" ? job.payload.trace_id.trim() : "";
  return fromPayload.length > 0 ? fromPayload : newTraceId();
}

export interface JobRunSummary {
  claimed: number;
  done: number;
  failed: number;
  /** Failed attempts put back in the queue with a backoff. */
  retried: number;
}

/** Total attempts before a job is parked as `failed`. */
export const JOB_MAX_ATTEMPTS = 3;
const JOB_RETRY_BASE_MS = 30_000;
const JOB_RETRY_MAX_MS = 30 * 60_000;

/** Exponential backoff: 30 s, 1 min, 2 min, ... capped at 30 min. */
export function jobRetryDelayMs(attempts: number): number {
  return Math.min(JOB_RETRY_BASE_MS * 2 ** Math.max(0, attempts), JOB_RETRY_MAX_MS);
}

export async function runDueJobs(input: {
  store: JobStore;
  executor: JobExecutor;
  now?: Date;
  limit?: number;
}): Promise<JobRunSummary> {
  const nowIso = (input.now ?? new Date()).toISOString();
  const due = await input.store.claimDue(nowIso, input.limit ?? 10);

  let done = 0;
  let failed = 0;
  let retried = 0;
  for (const job of due) {
    try {
      const result = await input.executor.execute(job);
      await input.store.markDone(job.id, result ?? undefined);
      done += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // A reminder must not disappear because of one transient send error.
      if (job.attempts < JOB_MAX_ATTEMPTS && input.store.reschedule) {
        const runAt = new Date(
          new Date(nowIso).getTime() + jobRetryDelayMs(job.attempts),
        ).toISOString();
        await input.store.reschedule(job.id, message, runAt);
        retried += 1;
      } else {
        await input.store.markFailed(job.id, message);
        failed += 1;
      }
    }
  }

  return { claimed: due.length, done, failed, retried };
}
