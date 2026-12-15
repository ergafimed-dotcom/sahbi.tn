/**
 * Queueing side of the follow-up path.
 *
 * A follow-up is only written when a real tick can honour it: the interval of
 * the scheduler that calls `/api/jobs/run` is read from
 * SAHBI_FOLLOWUP_TICK_MINUTES. Absent (the default today: the Vercel Hobby
 * cron is daily) or slower than FOLLOW_UP_MAX_TICK_MINUTES means "no scheduler":
 * nothing is inserted and the caller must tell the user plainly instead of
 * promising a check-in.
 *
 * Each cycle has its own idempotency key `followup:<target>:<cycle>`, so a
 * retried job never doubles a check-in.
 */

import { getSupabaseAdmin } from "@/lib/supabase/client";

import {
  cleanFollowUpLabel,
  FOLLOW_UP_FIRST_DELAY_MS,
  followUpTargetKey,
  parseFollowUpTarget,
  type FollowUpProgress,
  type FollowUpTarget,
} from "./follow-up";

export const FOLLOW_UP_TICK_ENV = "SAHBI_FOLLOWUP_TICK_MINUTES";
/** A tick slower than this cannot honour a 3/7/15-minute check-in. */
export const FOLLOW_UP_MAX_TICK_MINUTES = 7;

/**
 * Tick interval in minutes, or null when the scheduler is not configured.
 * Reads process.env by default; tests (and callers) pass an explicit map.
 */
export function followUpTickMinutes(
  env: Record<string, string | undefined> = process.env,
): number | null {
  const raw = env[FOLLOW_UP_TICK_ENV];
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export interface FollowUpJobInsert {
  user_id: string;
  kind: "follow_up";
  run_at: string;
  idempotency_key: string;
  status: "pending";
  payload: {
    user_id: string;
    phone: string;
    target: FollowUpTarget;
    label: string;
    cycle: number;
    last_progress?: FollowUpProgress;
  };
}

export type ScheduleFollowUpResult =
  | { scheduled: true; runAt: string; idempotencyKey: string }
  | { scheduled: false; reason: "no_scheduler" | "tick_too_slow" };

export interface ScheduleFollowUpDeps {
  now?: Date;
  /** Overrides SAHBI_FOLLOWUP_TICK_MINUTES (tests, or a known scheduler). */
  tickMinutes?: number | null;
  /** Persists the row; "exists" means the key was already there (still fine). */
  insertJob?: (row: FollowUpJobInsert) => Promise<"inserted" | "exists">;
}

export interface ScheduleFollowUpInput {
  userId: string;
  phone: string;
  target: FollowUpTarget;
  label?: string;
  /** 1-based number of the check-in being queued (first one: 1). */
  nextCycle?: number;
  /** Delay before it runs; defaults to the 5-minute first check-in. */
  delayMs?: number;
  /** Exact run time when the caller already estimated it. */
  runAt?: string;
  progress?: FollowUpProgress;
}

async function insertFollowUpJob(row: FollowUpJobInsert): Promise<"inserted" | "exists"> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("scheduled_jobs")
    .upsert(row, { onConflict: "idempotency_key", ignoreDuplicates: true })
    .select("id")
    .maybeSingle();
  if (error) {
    if (error.code === "23505") return "exists";
    throw new Error(error.message);
  }
  return data ? "inserted" : "exists";
}

/**
 * Queues one check-in cycle. Returns `scheduled: false` (and writes nothing)
 * when no frequent-enough tick exists. Throws on an unusable target: that is
 * a programming error, not a user-facing state.
 */
export async function scheduleFollowUp(
  input: ScheduleFollowUpInput,
  deps: ScheduleFollowUpDeps = {},
): Promise<ScheduleFollowUpResult> {
  const tick = deps.tickMinutes === undefined ? followUpTickMinutes() : deps.tickMinutes;
  if (tick === null) return { scheduled: false, reason: "no_scheduler" };
  if (tick > FOLLOW_UP_MAX_TICK_MINUTES) return { scheduled: false, reason: "tick_too_slow" };

  const userId = input.userId.trim();
  const phone = input.phone.trim();
  const target = parseFollowUpTarget(input.target);
  if (!userId || !phone || !target) throw new Error("Invalid follow-up target.");

  const rawCycle = Number(input.nextCycle);
  const cycle = Number.isFinite(rawCycle) && rawCycle >= 1 ? Math.floor(rawCycle) : 1;
  const runAt =
    input.runAt ??
    new Date(
      (deps.now ?? new Date()).getTime() +
        (Number.isFinite(input.delayMs) ? (input.delayMs as number) : FOLLOW_UP_FIRST_DELAY_MS),
    ).toISOString();
  const idempotencyKey = `followup:${followUpTargetKey(target)}:${cycle}`;

  const row: FollowUpJobInsert = {
    user_id: userId,
    kind: "follow_up",
    run_at: runAt,
    idempotency_key: idempotencyKey,
    status: "pending",
    payload: {
      user_id: userId,
      phone,
      target,
      label: cleanFollowUpLabel(input.label),
      cycle,
      ...(input.progress ? { last_progress: input.progress } : {}),
    },
  };

  await (deps.insertJob ?? insertFollowUpJob)(row);
  return { scheduled: true, runAt, idempotencyKey };
}

/**
 * `scheduleNext` for the follow-up executor: one cycle, same target, the run
 * time already estimated by the executor.
 */export function createFollowUpScheduleNext(deps: ScheduleFollowUpDeps = {}) {
  return async (input: {
    userId: string;
    phone: string;
    target: FollowUpTarget;
    label: string;
    nextCycle: number;
    runAt: string;
    progress: FollowUpProgress;
  }): Promise<{ scheduled: boolean; reason?: string }> => {
    const result = await scheduleFollowUp(
      {
        userId: input.userId,
        phone: input.phone,
        target: input.target,
        label: input.label,
        nextCycle: input.nextCycle,
        runAt: input.runAt,
        progress: input.progress,
      },
      deps,
    );
    return result.scheduled ? { scheduled: true } : { scheduled: false, reason: result.reason };
  };
}

export interface CancelFollowUpDeps {
  /** Cancels the pending cycles; returns how many were cancelled. */
  updateJobs?: (target: FollowUpTarget, nowIso: string) => Promise<number>;
}

/**
 * Cancels every pending check-in of one target (task completed or cancelled).
 * Idempotent: an already cancelled cycle is simply not selected.
 */
export async function cancelFollowUpJobs(
  target: FollowUpTarget,
  deps: CancelFollowUpDeps = {},
): Promise<number> {
  const parsed = parseFollowUpTarget(target);
  if (!parsed) return 0;
  const nowIso = new Date().toISOString();
  if (deps.updateJobs) return deps.updateJobs(parsed, nowIso);

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("scheduled_jobs")
    .update({ status: "cancelled", updated_at: nowIso })
    .eq("status", "pending")
    .eq("kind", "follow_up")
    .contains("payload", { target: { kind: parsed.kind, id: parsed.id } })
    .select("id");
  if (error) throw new Error(error.message);
  return data?.length ?? 0;
}
