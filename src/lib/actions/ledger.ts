/**
 * Deterministic action ledger (Supabase `action_logs`).
 *
 * Every REAL action the server performs is written here the moment it
 * finishes (or fails). The brain reads the last few rows into the next
 * turn's context, so it can neither deny an action that happened nor claim
 * one that did not. Pending external actions stay in `action_approvals`
 * until the user explicitly confirms; only then are they executed and
 * logged here.
 *
 * Writes are best-effort by design: an observability row must never break a
 * reply the user already received.
 */

import { getSupabaseAdmin } from "@/lib/supabase/client";

export const ACTION_KINDS = {
  email: "email",
  page: "page",
  dashboard: "dashboard",
  task: "task",
  appConnect: "app_connect",
  appExecute: "app_execute",
  search: "search",
  memory: "memory",
  background: "background",
} as const;

export type ActionKind = (typeof ACTION_KINDS)[keyof typeof ACTION_KINDS];

export type ActionStatus = "pending" | "completed" | "failed" | "cancelled";

export interface ActionLog {
  id: string;
  user_id: string;
  kind: string;
  status: ActionStatus;
  summary: string;
  tool: string | null;
  payload: unknown;
  result: unknown;
  error: string | null;
  approval_id: string | null;
  trace_id: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface RecordActionInput {
  userId: string;
  kind: ActionKind | string;
  summary: string;
  status?: ActionStatus;
  tool?: string | null;
  payload?: unknown;
  result?: unknown;
  error?: string | null;
  approvalId?: string | null;
  traceId?: string | null;
}

interface ActionRow {
  id: string;
  user_id: string;
  kind: string;
  status: ActionStatus;
  summary: string;
  tool: string | null;
  payload: unknown;
  result: unknown;
  error: string | null;
  approval_id: string | null;
  trace_id: string | null;
  created_at: string;
  completed_at: string | null;
}

function mapRow(row: ActionRow): ActionLog {
  return {
    id: row.id,
    user_id: row.user_id,
    kind: row.kind,
    status: row.status,
    summary: row.summary,
    tool: row.tool ?? null,
    payload: row.payload ?? null,
    result: row.result ?? null,
    error: row.error ?? null,
    approval_id: row.approval_id ?? null,
    trace_id: row.trace_id ?? null,
    created_at: row.created_at,
    completed_at: row.completed_at ?? null,
  };
}

/** Inserts one ledger row. Returns null when the write failed (never throws). */
export async function recordAction(input: RecordActionInput): Promise<ActionLog | null> {
  const status = input.status ?? "completed";
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("action_logs")
      .insert({
        user_id: input.userId,
        kind: input.kind,
        status,
        summary: input.summary.slice(0, 500),
        tool: input.tool ?? null,
        payload: input.payload ?? null,
        result: input.result ?? null,
        error: input.error ?? null,
        approval_id: input.approvalId ?? null,
        trace_id: input.traceId ?? null,
        completed_at: status === "pending" ? null : new Date().toISOString(),
      })
      .select("*")
      .maybeSingle();
    if (error || !data) return null;
    return mapRow(data as ActionRow);
  } catch {
    return null;
  }
}

/** Last actions of ONE user, newest first. Empty on any failure. */
export async function recentActions(userId: string, limit = 5): Promise<ActionLog[]> {
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("action_logs")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(Math.max(1, Math.min(20, limit)));
    if (error || !data) return [];
    return (data as ActionRow[]).map(mapRow);
  } catch {
    return [];
  }
}

/** Resolves a pending row (completed/failed) with its real outcome. */
export async function finishAction(
  id: string,
  patch: {
    status: Exclude<ActionStatus, "pending">;
    summary?: string;
    result?: unknown;
    error?: string | null;
  },
): Promise<void> {
  try {
    await getSupabaseAdmin()
      .from("action_logs")
      .update({
        status: patch.status,
        ...(patch.summary ? { summary: patch.summary.slice(0, 500) } : {}),
        ...(patch.result !== undefined ? { result: patch.result } : {}),
        ...(patch.error !== undefined ? { error: patch.error } : {}),
        completed_at: new Date().toISOString(),
      })
      .eq("id", id);
  } catch {
    // Best-effort, like every other ledger write.
  }
}

/** One compact line per action, ready for the system prompt. */
export function formatActionLine(action: ActionLog): string {
  const when = action.created_at.slice(0, 16).replace("T", " ");
  const status =
    action.status === "completed"
      ? "✅"
      : action.status === "failed"
        ? "❌"
        : action.status === "pending"
          ? "⏳"
          : "🚫";
  return `${status} ${when} — ${action.summary}`;
}
