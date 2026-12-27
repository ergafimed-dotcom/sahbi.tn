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
  const payload =
    typeof row.payload === "object" && row.payload !== null
      ? (row.payload as Record<string, unknown>)
      : {};
  // Reminders for the same WhatsApp number are grouped so the runner can
  // deliver simultaneous ones as a single message.
  const groupable =
    row.kind === "commitment_reminder" || row.kind === "recurring_reminder";
  // Explicit Telegram and WhatsApp reminders for one number must never merge
  // into the same message: channel keeps their batches separate. WhatsApp
  // (tagged or legacy untagged) reminders share one batch.
  const channel = payload.channel === "telegram" ? ":telegram" : "";
  const groupKey =
    groupable && typeof payload.phone === "string" && payload.phone.length > 0
      ? `reminder:${payload.phone}${channel}`
      : undefined;
  return {
    id: row.id,
    kind: row.kind,
    payload,
    attempts: row.attempts ?? 0,
    ...(row.run_at ? { runAt: row.run_at } : {}),
    ...(groupKey ? { groupKey } : {}),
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

    async markDone(id, result) {
      const supabase = getSupabaseAdmin();
      const patch: Record<string, unknown> = {
        status: "done",
        last_error: null,
        updated_at: new Date().toISOString(),
      };
      if (result?.traceId) patch.last_trace_id = result.traceId;
      if (result?.waMessageId) {
        // The payload stays the input record; adding the Meta id makes the
        // sent message joinable with `messages.wa_message_id` and statuses.
        const { data: row, error: readError } = await supabase
          .from("scheduled_jobs")
          .select("payload")
          .eq("id", id)
          .maybeSingle();
        if (readError) throw new Error(readError.message);
        const payload =
          typeof row?.payload === "object" &&
          row.payload !== null &&
          !Array.isArray(row.payload)
            ? (row.payload as Record<string, unknown>)
            : {};
        patch.payload = { ...payload, wa_message_id: result.waMessageId };
      }
      const { error } = await supabase.from("scheduled_jobs").update(patch).eq("id", id);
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
