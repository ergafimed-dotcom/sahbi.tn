/**
 * Message retention: keep only the newest N active messages per user.
 *
 * The unified brain reads a 12-message window, so 30 rows per user is more
 * than enough context while keeping the table bounded. Runs inside the
 * background job tick, never on the reply path.
 */

import { getSupabaseAdmin } from "@/lib/supabase/client";

/** Default retention window (spec: last 30 active messages). */
export const MESSAGES_RETENTION_KEEP = 30;

export async function trimMessagesPerUser(input: {
  keep?: number;
  /** Users scanned per tick, oldest activity first. */
  limitUsers?: number;
} = {}): Promise<{ scanned: number; removed: number }> {
  const admin = getSupabaseAdmin();
  const keep = Math.max(2, input.keep ?? MESSAGES_RETENTION_KEEP);
  const limitUsers = Math.max(1, Math.min(200, input.limitUsers ?? 50));

  const { data: users, error } = await admin
    .from("users")
    .select("id")
    .order("updated_at", { ascending: true })
    .limit(limitUsers);
  if (error || !users) throw new Error(error?.message ?? "users query failed");

  let removed = 0;
  for (const user of users as Array<{ id: string }>) {
    // Everything beyond the newest `keep` rows is deleted in one statement.
    const { data: stale, error: staleError } = await admin
      .from("messages")
      .select("id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .range(keep, keep + 999);
    if (staleError || !stale || stale.length === 0) continue;

    const ids = (stale as Array<{ id: string }>).map((row) => row.id);
    // PostgREST puts `in` filters in the URL: delete in small chunks so the
    // request never hits the query-length limit (a silent 414 otherwise).
    for (let index = 0; index < ids.length; index += 50) {
      const chunk = ids.slice(index, index + 50);
      const { error: deleteError, count } = await admin
        .from("messages")
        .delete({ count: "exact" })
        .in("id", chunk);
      if (!deleteError) removed += count ?? chunk.length;
    }
  }

  return { scanned: users.length, removed };
}
