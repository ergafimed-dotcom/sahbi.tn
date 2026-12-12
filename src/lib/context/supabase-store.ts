/** Supabase-backed implementation of the unified context store. */

import { recentActions } from "@/lib/actions/ledger";
import { getSupabaseAdmin } from "@/lib/supabase/client";
import { createSupabaseMemoryService } from "@/memory";

import type {
  ContextApproval,
  ContextMessage,
  ContextPreference,
  ContextStore,
  ContextTask,
} from "./builder";

export function createSupabaseContextStore(): ContextStore {
  return {
    async recentMessages(userId, limit) {
      const { data, error } = await getSupabaseAdmin()
        .from("messages")
        .select("role,content,wa_message_id")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error || !data) return [];
      return (data as ContextMessage[]).reverse();
    },

    async preferences(userId): Promise<ContextPreference[]> {
      const memory = createSupabaseMemoryService();
      const rows = await memory.preferences.list(userId);
      return rows.map((row) => ({ key: row.key, value: row.value }));
    },

    async openTasks(userId): Promise<ContextTask[]> {
      const memory = createSupabaseMemoryService();
      const rows = await memory.commitments.list(userId, { status: "open" });
      return rows.slice(0, 10).map((row) => ({ title: row.title, due_at: row.due_at }));
    },

    recentActions(userId, limit) {
      return recentActions(userId, limit);
    },

    async pendingApprovals(userId): Promise<ContextApproval[]> {
      const { data, error } = await getSupabaseAdmin()
        .from("action_approvals")
        .select("action_type,preview_summary")
        .eq("user_id", userId)
        .eq("status", "pending")
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(3);
      if (error || !data) return [];
      return data as ContextApproval[];
    },
  };
}

/**
 * Removes past messages that quote a memory the user just deleted, so the
 * model cannot repeat it from the history. Postgres ilike per needle: the
 * volume is tiny (one user's last messages).
 */
export async function eraseMessagesMentioning(
  userId: string,
  needles: string[],
): Promise<number> {
  const cleaned = needles.map((needle) => needle.trim()).filter((needle) => needle.length >= 3);
  if (cleaned.length === 0) return 0;

  let removed = 0;
  for (const needle of cleaned.slice(0, 10)) {
    const { data, error } = await getSupabaseAdmin()
      .from("messages")
      .delete()
      .eq("user_id", userId)
      .ilike("content", `%${needle}%`)
      .select("id");
    if (!error && data) removed += data.length;
  }
  return removed;
}
