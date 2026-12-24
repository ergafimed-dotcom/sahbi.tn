/**
 * The two deletion flows the user can start in chat:
 *   account  : full deletion, reversible for 7 days, needs a 6-digit code
 *   messages : conversation log only, the account stays
 *
 * The bot only says "done" when the RPC below really ran. The heavy erasing
 * is one atomic SECURITY DEFINER function (migration 0018), so a crash can
 * never leave half a user behind.
 */

import { createHash, randomInt } from "node:crypto";
import { rm } from "node:fs/promises";

import type { SupabaseClient } from "@supabase/supabase-js";

import { clearPendingIntegration } from "@/lib/composio/pending";
import { createSupabaseMemoryService } from "@/memory";
import { PROMO_LAST_SHOWN_PREF_KEY } from "@/lib/promo/promo";
import { pendingReminderFile } from "@/whatsapp/pending-reminders";

export const DELETION_CODE_TTL_MS = 15 * 60_000;
export const DELETION_EXECUTE_AFTER_MS = 7 * 24 * 60 * 60_000;
export const DELETION_MAX_ATTEMPTS = 5;

export interface DeletionRow {
  id: string;
  user_id: string | null;
  account_id: string | null;
  phone: string;
  kind: string;
  status: string;
  code_hash: string;
  attempts: number;
  requested_at: string;
  confirmed_at: string | null;
  execute_after: string | null;
}

/** Removes every local trace of one phone (pending-state files only). */
async function eraseLocalMemory(phone: string, baseDir = process.cwd()): Promise<void> {
  await rm(pendingReminderFile(phone, baseDir), { force: true }).catch(() => {});
  await clearPendingIntegration(phone).catch(() => {});
  try {
    const memory = createSupabaseMemoryService();
    const user = await memory.accounts.getOrCreateByPhone(phone);
    await memory.preferences.remove(user.id, PROMO_LAST_SHOWN_PREF_KEY);
  } catch {
    // Best effort: the Supabase account purge removes remaining rows.
  }
}

export function generateDeletionCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashDeletionCode(code: string): string {
  return createHash("sha256").update(`sahbi-delete:${code.trim()}`).digest("hex");
}

/** Card sent BEFORE confirmation: explains the consequences and the code. */
export function deletionOfferCard(code: string): string {
  return [
    "⚠️ طلب حذف الحساب كاملاً",
    "بعد التأكيد: تتوقف المساعدة فوراً، وتُلغى الاتصالات بهذا الرقم، وتُحذف بيانات مفاتيح الأطراف.",
    "الحذف الكامل يتم بعد 7 أيام، ويمكنك التراجع عنه حتى ذلك الوقت.",
    `رمز التأكيد: ${code}`,
    "الرمز صالح 15 دقيقة. اكتبه هنا للتأكيد، أو اكتب: تراجع",
  ].join("\n");
}

/** Card sent AFTER confirmation, in the exact requested shape. */
export function deletionConfirmedCard(executeAfter: string, code: string): string {
  const date = executeAfter.slice(0, 10);
  return [
    "تم حذف الحساب كاملاً.",
    "ستتوقف المساعدة فوراً، وتُلغى الاتصالات بهذا الرقم، وتُحذف بيانات مفاتيح الأطراف.",
    `الحذف الكامل يتم بعد 7 أيام (${date})، ويمكن التراجع عنه حتى ذلك الوقت.`,
    `رمز التأكيد: ${code}`,
    "للتراجع اكتب: تراجع عن الحذف",
  ].join("\n");
}

/** Confirmed (not yet executed) account deletion for this phone, if any. */
export async function getActiveAccountDeletion(
  admin: SupabaseClient,
  phone: string,
): Promise<DeletionRow | null> {
  const { data, error } = await admin
    .from("deletion_requests")
    .select(
      "id,user_id,account_id,phone,kind,status,code_hash,attempts,requested_at,confirmed_at,execute_after",
    )
    .eq("phone", phone)
    .eq("status", "confirmed")
    .order("confirmed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as DeletionRow | null) ?? null;
}

/** Creates (or refreshes) a pending full-account deletion and returns its code. */
export async function requestAccountDeletion(input: {
  admin: SupabaseClient;
  userId: string;
  accountId: string;
  phone: string;
  now?: number;
}): Promise<{ alreadyConfirmed: boolean; code: string }> {
  const now = input.now ?? Date.now();
  const { data, error } = await input.admin
    .from("deletion_requests")
    .select("id,status")
    .eq("phone", input.phone)
    .in("status", ["pending", "confirmed"])
    .order("requested_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const existing = data as { id: string; status: string } | null;
  if (existing?.status === "confirmed") return { alreadyConfirmed: true, code: "" };

  const code = generateDeletionCode();
  if (existing?.status === "pending") {
    const { error: updateError } = await input.admin
      .from("deletion_requests")
      .update({
        code_hash: hashDeletionCode(code),
        requested_at: new Date(now).toISOString(),
        attempts: 0,
      })
      .eq("id", existing.id);
    if (updateError) throw new Error(updateError.message);
  } else {
    const { error: insertError } = await input.admin.from("deletion_requests").insert({
      user_id: input.userId,
      account_id: input.accountId,
      phone: input.phone,
      kind: "account",
      code_hash: hashDeletionCode(code),
    });
    if (insertError) throw new Error(insertError.message);
  }
  return { alreadyConfirmed: false, code };
}

export type ConfirmDeletionResult =
  | { ok: true; executeAfter: string }
  | { ok: false; reason: "none" | "expired" | "locked" | "wrong"; attemptsLeft?: number };

/** Checks the 6-digit code and schedules the deletion exactly 7 days ahead. */
export async function confirmAccountDeletion(input: {
  admin: SupabaseClient;
  phone: string;
  code: string;
  now?: number;
}): Promise<ConfirmDeletionResult> {
  const now = input.now ?? Date.now();
  const { data, error } = await input.admin
    .from("deletion_requests")
    .select("id,code_hash,attempts,requested_at")
    .eq("phone", input.phone)
    .eq("status", "pending")
    .order("requested_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as {
    id: string;
    code_hash: string;
    attempts: number;
    requested_at: string;
  } | null;
  if (!row) return { ok: false, reason: "none" };

  if (now - Date.parse(row.requested_at) > DELETION_CODE_TTL_MS) {
    await input.admin
      .from("deletion_requests")
      .update({ status: "cancelled", cancelled_at: new Date(now).toISOString() })
      .eq("id", row.id);
    return { ok: false, reason: "expired" };
  }
  if (row.attempts >= DELETION_MAX_ATTEMPTS) return { ok: false, reason: "locked" };

  if (hashDeletionCode(input.code) !== row.code_hash) {
    const attempts = row.attempts + 1;
    await input.admin.from("deletion_requests").update({ attempts }).eq("id", row.id);
    return {
      ok: false,
      reason: "wrong",
      attemptsLeft: Math.max(0, DELETION_MAX_ATTEMPTS - attempts),
    };
  }

  const executeAfter = new Date(now + DELETION_EXECUTE_AFTER_MS).toISOString();
  // Conditional on pending: a concurrent rollback must win, and a zero-row
  // update must never be reported as "confirmed".
  const { data: confirmed, error: confirmError } = await input.admin
    .from("deletion_requests")
    .update({
      status: "confirmed",
      confirmed_at: new Date(now).toISOString(),
      execute_after: executeAfter,
    })
    .eq("id", row.id)
    .eq("status", "pending")
    .select("id");
  if (confirmError) throw new Error(confirmError.message);
  if (!confirmed || (confirmed as Array<{ id: string }>).length === 0) {
    return { ok: false, reason: "none" };
  }
  return { ok: true, executeAfter };
}

/** Cancels a pending or confirmed deletion (the 7-day rollback). */
export async function cancelDeletion(input: {
  admin: SupabaseClient;
  phone: string;
  now?: number;
}): Promise<boolean> {
  const now = input.now ?? Date.now();
  const { data, error } = await input.admin
    .from("deletion_requests")
    .update({ status: "cancelled", cancelled_at: new Date(now).toISOString() })
    .eq("phone", input.phone)
    .in("status", ["pending", "confirmed"])
    .select("id");
  if (error) throw new Error(error.message);
  return ((data as Array<{ id: string }> | null) ?? []).length > 0;
}

/** Erases message history only (account, credits and tasks stay). */
export async function eraseMessageHistory(input: {
  admin: SupabaseClient;
  userId: string;
  phone: string;
  localBaseDir?: string;
}): Promise<Record<string, number>> {
  const { data, error } = await input.admin.rpc("delete_message_history", {
    p_user_id: input.userId,
    p_phone: input.phone,
  });
  if (error) throw new Error(error.message);
  await eraseLocalMemory(input.phone, input.localBaseDir ?? process.cwd());
  return (data as Record<string, number> | null) ?? {};
}

/**
 * Runs the 7-day-old confirmed deletions. Called by the protected jobs tick,
 * so the promise is real even if the chat is closed.
 */
export async function purgeDueDeletions(input: {
  admin: SupabaseClient;
  now?: number;
  localBaseDir?: string;
  /** Injectable for tests; defaults to revoking Composio accounts. */
  removeExternalAccounts?: (
    userId: string,
  ) => Promise<{ deleted: number; failed: number }>;
}): Promise<{ purged: number; failed: number }> {
  const now = input.now ?? Date.now();
  const { data, error } = await input.admin
    .from("deletion_requests")
    .select("id,user_id,account_id,phone,execute_after")
    .eq("status", "confirmed")
    .lte("execute_after", new Date(now).toISOString())
    .limit(20);
  if (error) throw new Error(error.message);

  let purged = 0;
  let failed = 0;
  for (const row of (data ?? []) as Array<{
    id: string;
    user_id: string | null;
    account_id: string | null;
    phone: string;
  }>) {
    // A rollback may have landed since the list was read: re-check first.
    const { data: fresh } = await input.admin
      .from("deletion_requests")
      .select("status,execute_after")
      .eq("id", row.id)
      .maybeSingle();
    const freshRow = fresh as { status?: string; execute_after?: string | null } | null;
    if (
      !freshRow ||
      freshRow.status !== "confirmed" ||
      !freshRow.execute_after ||
      Date.parse(freshRow.execute_after) > now
    ) {
      continue;
    }

    // Published pages first: once the DB row is gone their slugs are lost.
    if (row.user_id) {
      const { data: pageRows } = await input.admin
        .from("user_pages")
        .select("slug")
        .eq("user_id", row.user_id);
      const slugs = ((pageRows ?? []) as Array<{ slug?: string }>)
        .map((page) => page.slug)
        .filter((slug): slug is string => typeof slug === "string");
      if (slugs.length > 0) {
        try {
          const { deletePublishedPages } = await import("@/lib/pages/publisher");
          await deletePublishedPages(slugs);
        } catch {
          failed++;
          continue;
        }
      }
    }

    // External accounts first: if Composio cannot be reached, keep the row
    // and retry next tick instead of losing the only ids that can revoke it.
    if (row.user_id) {
      try {
        const remover =
          input.removeExternalAccounts ??
          (async (userId: string) => {
            const { deleteUserConnectedAccounts } = await import(
              "@/lib/composio/sessions"
            );
            return deleteUserConnectedAccounts(userId);
          });
        const external = await remover(row.user_id);
        if (external.failed > 0) {
          failed++;
          continue;
        }
      } catch {
        failed++;
        continue;
      }
    }

    const { error: rpcError } = await input.admin.rpc("delete_account_data", {
      p_user_id: row.user_id,
      p_account_id: row.account_id,
      p_phone: row.phone,
    });
    if (rpcError) {
      failed++;
      continue;
    }
    await eraseLocalMemory(row.phone, input.localBaseDir ?? process.cwd());
    purged++;
  }
  return { purged, failed };
}
