/**
 * Erasing ONE account's data, always scoped by the account resolved from a
 * session code (never by anything the caller types):
 *
 *   pages        published web pages / mini-sites (Cloudflare KV + user_pages)
 *   memory       saved preferences, people, commitments, conversation log
 *   tasks        scheduled jobs and reminders
 *   integrations linked apps (OAuth/integration rows + Composio accounts)
 *   projects     generated web projects (user_pages kind='page') + their KV
 *
 * `eraseAccount` is the Danger Zone: pages, external accounts and every row
 * tied to the account are removed immediately, then the caller signs out.
 * Every query is filtered by ids derived from the session code only.
 */

import { getAccountStore } from "@/lib/accounts";
import { deleteUserConnectedAccounts } from "@/lib/composio/sessions";
import { deletePublishedPages, myPagesBaseUrl, publicPagesBaseUrl } from "@/lib/pages/publisher";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const ERASE_CATEGORIES = ["pages", "memory", "tasks", "integrations", "projects"] as const;
export type EraseCategory = (typeof ERASE_CATEGORIES)[number];

export interface AccountScope {
  accountId: string;
  /** Every WhatsApp number linked to the account (E.164 as stored). */
  phones: string[];
  /** users.id rows behind those numbers: the owner of memory/pages/tasks. */
  userIds: string[];
}

/** Digits only, last 8: the one suffix shared by every stored phone format. */
function tail8(phone: string): string {
  return phone.replace(/\D/g, "").slice(-8);
}

/**
 * Resolves the session code to the account and the users behind it.
 * Null when the code opens no account: callers answer 401, never "done".
 */
export async function resolveAccountScope(code: string): Promise<AccountScope | null> {
  const summary = await (await getAccountStore()).get(code);
  if (!summary) return null;
  const accountId = summary.account.id;
  const admin = getSupabaseAdmin();

  const { data: identityRows, error: identityError } = await admin
    .from("account_identities")
    .select("phone")
    .eq("account_id", accountId);
  if (identityError) throw new Error(identityError.message);
  const phones = [
    ...new Set(
      ((identityRows ?? []) as Array<{ phone?: string | null }>)
        .map((row) => row.phone)
        .filter((phone): phone is string => typeof phone === "string" && phone.length > 0),
    ),
  ];

  const userIds = new Set<string>();
  if (phones.length > 0) {
    const { data: exact } = await admin.from("users").select("id").in("phone", phones);
    for (const row of (exact ?? []) as Array<{ id: string }>) userIds.add(row.id);
    // Identities are stored as +216…, 216… or the national part depending on
    // the entry point: match the shared 8-digit suffix too, never a prefix.
    for (const phone of phones) {
      const suffix = tail8(phone);
      if (suffix.length < 8) continue;
      const { data: loose } = await admin
        .from("users")
        .select("id")
        .ilike("phone", `%${suffix}`);
      for (const row of (loose ?? []) as Array<{ id: string }>) userIds.add(row.id);
    }
  }

  return { accountId, phones, userIds: [...userIds] };
}

/** Deletes the KV copies first; a KV failure leaves the DB rows for a retry. */
async function erasePages(
  scope: AccountScope,
  kind: "page" | null,
): Promise<Record<string, number>> {
  if (scope.userIds.length === 0) return { pages: 0, kv: 0 };
  const admin = getSupabaseAdmin();
  let query = admin.from("user_pages").select("slug,base_url").in("user_id", scope.userIds);
  if (kind) query = query.eq("kind", kind);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as Array<{ slug?: string; base_url?: string | null }>).filter(
    (row): row is { slug: string; base_url?: string | null } =>
      typeof row.slug === "string" && row.slug.length > 0,
  );
  const slugs = [...new Set(rows.map((row) => row.slug))];

  let kv = 0;
  if (slugs.length > 0) {
    // Both hostnames share the same KV; the second host is only a retry when
    // the first is blocked (edge rule, deploy).
    try {
      kv = await deletePublishedPages(slugs, { baseUrl: myPagesBaseUrl() });
    } catch {
      kv = await deletePublishedPages(slugs, { baseUrl: publicPagesBaseUrl() });
    }
  }

  let deleted = 0;
  if (slugs.length > 0) {
    const { data: removed, error: deleteError } = await admin
      .from("user_pages")
      .delete()
      .in("user_id", scope.userIds)
      .in("slug", slugs)
      .select("slug");
    if (deleteError) throw new Error(deleteError.message);
    deleted = ((removed ?? []) as Array<{ slug: string }>).length;
  }
  return { pages: deleted, kv };
}

async function countDelete(
  table: string,
  column: string,
  values: string[],
): Promise<number> {
  if (values.length === 0) return 0;
  const { data, error } = await getSupabaseAdmin()
    .from(table)
    .delete()
    .in(column, values)
    .select("*");
  if (error) throw new Error(`${table}: ${error.message}`);
  return ((data ?? []) as unknown[]).length;
}

/** Deletes one category for the scope and reports what really went away. */
export async function eraseCategory(
  scope: AccountScope,
  category: EraseCategory,
): Promise<Record<string, number>> {
  switch (category) {
    case "pages":
      return await erasePages(scope, null);
    case "projects":
      return await erasePages(scope, "page");
    case "memory": {
      const result: Record<string, number> = {};
      for (const table of ["preferences", "people", "commitments", "messages"]) {
        result[table] = await countDelete(table, "user_id", scope.userIds);
      }
      return result;
    }
    case "tasks":
      return { scheduled_jobs: await countDelete("scheduled_jobs", "user_id", scope.userIds) };
    case "integrations": {
      const result: Record<string, number> = {
        user_integrations: await countDelete("user_integrations", "account_id", [scope.accountId]),
        composio_sessions: await countDelete("composio_sessions", "user_id", scope.userIds),
        composio_accounts: 0,
      };
      for (const userId of scope.userIds) {
        const deleted = await deleteUserConnectedAccounts(userId);
        result.composio_accounts =
          (result.composio_accounts ?? 0) + deleted.deleted;
        if (deleted.failed > 0) {
          throw new Error(
            `Composio: ${deleted.failed} compte(s) lié(s) n'ont pas pu être révoqués.`,
          );
        }
      }
      return result;
    }
  }
}

export interface EraseAccountResult {
  pages: number;
  kv: number;
  composio: number;
  finished: boolean;
}

/**
 * Danger Zone: immediate, irreversible deletion of the account.
 *
 * Order matters: the published pages are removed while their slugs still
 * exist, the external apps are revoked before the only ids that can revoke
 * them are erased, and only then the database rows go. Any failure stops
 * before the database (the account stays, the user can retry) instead of
 * leaving untraceable data behind.
 */
export async function eraseAccount(scope: AccountScope): Promise<EraseAccountResult> {
  const admin = getSupabaseAdmin();

  // 1. Published pages (KV) and their index: all of them, dashboards included.
  const pages = await erasePages(scope, null);

  // 2. External app accounts (Composio) of every linked user.
  let composio = 0;
  for (const userId of scope.userIds) {
    const revoked = await deleteUserConnectedAccounts(userId);
    composio += revoked.deleted;
    if (revoked.failed > 0) {
      throw new Error(
        `Composio: ${revoked.failed} compte(s) lié(s) n'ont pas pu être révoqués.`,
      );
    }
  }

  // 3. Rows that carry a phone/email but are not cascaded from accounts.
  for (const phone of scope.phones) {
    await admin.from("invitation_requests").delete().eq("whatsapp", phone);
    await admin.from("deletion_requests").delete().eq("phone", phone);
  }
  for (const userId of scope.userIds) {
    await admin.from("deletion_requests").delete().eq("user_id", userId);
  }

  // 4. The account itself: migration 0019's eraser removes accounts/users,
  //    and the FKs (on delete cascade) take the rest of the rows with it.
  const { error } = await admin.rpc("delete_account_data", {
    p_user_id: scope.userIds[0] ?? null,
    p_account_id: scope.accountId,
    p_phone: scope.phones[0] ?? null,
  });
  if (error) throw new Error(error.message);

  // 5. Any user row the RPC could not match by phone.
  let finished = true;
  for (const userId of scope.userIds) {
    const { error: userError } = await admin.from("users").delete().eq("id", userId);
    if (userError) finished = false;
  }

  return { pages: pages.pages ?? 0, kv: pages.kv ?? 0, composio, finished };
}
