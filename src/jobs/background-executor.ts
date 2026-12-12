/**
 * Background job executor: the asynchronous half of the unified brain.
 *
 * Heavy or non-chat work (retention sweeps, queued notifications) is written
 * to `scheduled_jobs` and executed by the protected tick, never inline in the
 * WhatsApp reply. Unknown kinds fail loudly instead of being silently
 * swallowed, so a queue entry can never stay "done" without doing its work.
 */

import { ACTION_KINDS, recordAction } from "@/lib/actions/ledger";
import { getSupabaseAdmin } from "@/lib/supabase/client";

import type { DueJob, JobExecutor } from "./runner";

export interface BackgroundContext {
  /** Sends a WhatsApp text to a user phone (already resolved server-side). */
  send(input: { to: string; text: string }): Promise<void>;
  /** Trims every user's messages to the newest `keep` rows; returns removed. */
  trimMessages(keep: number): Promise<number>;
  /** Resolves a user id to its E.164 phone, or null. */
  getUserPhone(userId: string): Promise<string | null>;
}

/** Keep only the last N active messages per user (spec: 30). */
export const MESSAGES_RETENTION_LIMIT = 30;

export function createBackgroundExecutor(context: BackgroundContext): JobExecutor {
  return {
    async execute(job: DueJob) {
      if (job.kind === "messages_retention") {
        await context.trimMessages(MESSAGES_RETENTION_LIMIT);
        return;
      }

      if (job.kind !== "background_task") {
        throw new Error(`Unsupported background job kind: ${job.kind}`);
      }

      const userId = typeof job.payload.user_id === "string" ? job.payload.user_id : "";
      const summary =
        typeof job.payload.summary === "string" && job.payload.summary.trim().length > 0
          ? job.payload.summary.trim()
          : "مهمة خلفية";
      const notify =
        typeof job.payload.notify_text === "string" ? job.payload.notify_text.trim() : "";

      if (userId) {
        await recordAction({
          userId,
          kind: ACTION_KINDS.background,
          summary,
          tool: "background_task",
          payload: job.payload,
          traceId: typeof job.payload.trace_id === "string" ? job.payload.trace_id : null,
        });
      }

      if (notify) {
        const phone =
          typeof job.payload.phone === "string" && job.payload.phone
            ? job.payload.phone
            : userId
              ? await context.getUserPhone(userId)
              : null;
        if (!phone) throw new Error("Cannot notify: no phone for this background job.");
        await context.send({ to: phone, text: notify });
      }
    },
  };
}

/** Queues one background task (idempotent on its key). Returns the job id. */
export async function enqueueBackgroundTask(input: {
  userId: string;
  summary: string;
  runAt?: Date;
  idempotencyKey?: string;
  notifyText?: string;
  payload?: Record<string, unknown>;
}): Promise<string> {
  const admin = getSupabaseAdmin();
  const key = input.idempotencyKey ?? `background:${input.userId}:${Date.now()}`;
  const { data, error } = await admin
    .from("scheduled_jobs")
    .upsert(
      {
        user_id: input.userId,
        kind: "background_task",
        run_at: (input.runAt ?? new Date()).toISOString(),
        idempotency_key: key,
        status: "pending",
        payload: {
          user_id: input.userId,
          summary: input.summary,
          ...(input.notifyText ? { notify_text: input.notifyText } : {}),
          ...(input.payload ?? {}),
        },
      },
      { onConflict: "idempotency_key", ignoreDuplicates: true },
    )
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.id ?? key;
}
