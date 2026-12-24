/** Supabase-backed durable job store (claim by compare-and-set). */

import { getSupabaseAdmin } from "@/lib/supabase/client";

import type { DueJob, JobStore } from "./runner";

interface JobRow {
  id: string;
  kind: string;
  payload: unknown;
  attempts: number | null;
  run_at?: string | null;
}

function toJob(row: JobRow): DueJob {
  return {
    id: row.id,
    kind: row.kind,
    payload:
      typeof row.payload === "object" && row.payload !== null
        ? (row.payload as Record<string, unknown>)
        : {},
    attempts: row.attempts ?? 0,
    ...(row.run_at ? { runAt: row.run_at } : {}),
  };
}

export function createSupabaseJobStore(): JobStore {
  return {
    async claimDue(nowIso, limit) {
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from("scheduled_jobs")
        .select("id, kind, payload, attempts, run_at")
        .eq("status", "pending")
        .lte("run_at", nowIso)
        .order("run_at", { ascending: true })
        .limit(limit);
      if (error) throw new Error(error.message);

      const claimed: DueJob[] = [];
      for (const row of (data ?? []) as JobRow[]) {
        const { data: updated, error: updateError } = await supabase
          .from("scheduled_jobs")
          .update({
            status: "running",
            attempts: (row.attempts ?? 0) + 1,
            updated_at: new Date().toISOString(),
          })
          .eq("id", row.id)
          .eq("status", "pending")
          .select("id, kind, payload, attempts, run_at")
          .maybeSingle();
        if (updateError) throw new Error(updateError.message);
        if (updated) claimed.push(toJob(updated as JobRow));
      }
      return claimed;
    },

    async markDone(id) {
      const { error } = await getSupabaseAdmin()
        .from("scheduled_jobs")
        .update({ status: "done", last_error: null, updated_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw new Error(error.message);
    },

    async markFailed(id, message) {
      const { error } = await getSupabaseAdmin()
        .from("scheduled_jobs")
        .update({
          status: "failed",
          last_error: message.slice(0, 1000),
          updated_at: new Date().toISOString(),
        })
        .eq("id", id);
      if (error) throw new Error(error.message);
    },

    async reschedule(id, message, runAt) {
      const { error } = await getSupabaseAdmin()
        .from("scheduled_jobs")
        .update({
          status: "pending",
          run_at: runAt,
          last_error: message.slice(0, 1000),
          updated_at: new Date().toISOString(),
        })
        .eq("id", id);
      if (error) throw new Error(error.message);
    },
  };
}
