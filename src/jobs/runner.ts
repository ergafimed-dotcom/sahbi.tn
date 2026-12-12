/** Durable job loop: claim due jobs, execute, mark done/failed. */

export interface DueJob {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  attempts: number;
}

export interface JobStore {
  /** Atomically claims pending jobs whose run_at is due. */
  claimDue(nowIso: string, limit: number): Promise<DueJob[]>;
  markDone(id: string): Promise<void>;
  markFailed(id: string, error: string): Promise<void>;
}

export interface JobExecutor {
  execute(job: DueJob): Promise<void>;
}

export interface JobRunSummary {
  claimed: number;
  done: number;
  failed: number;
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
  for (const job of due) {
    try {
      await input.executor.execute(job);
      await input.store.markDone(job.id);
      done += 1;
    } catch (error) {
      await input.store.markFailed(
        job.id,
        error instanceof Error ? error.message : String(error),
      );
      failed += 1;
    }
  }

  return { claimed: due.length, done, failed };
}
