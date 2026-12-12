/**
 * Supabase implementations of the memory ports.
 *
 * All access goes through the service-role client; every per-user query is
 * filtered by user_id (reads) or includes it in the row / where clause
 * (writes), so one user can never touch another user's data. Rows are mapped
 * with runtime validation and every database failure surfaces as
 * AppError("DB_ERROR").
 */

import {
  AppError,
  type ActionApproval,
  type ApprovalService,
  type MemoryService,
} from "@/lib/contracts";
import { getSupabaseAdmin } from "@/lib/supabase/client";

import {
  mapApprovalRow,
  mapCommitmentRow,
  mapMessageRow,
  mapPersonRow,
  mapPreferenceRow,
  mapUserRow,
} from "./mappers";
import { createApprovalService, type ApprovalStore } from "./approvals";

interface DbFailure {
  message: string;
}

function dbError(operation: string, cause: unknown): AppError {
  const reason =
    cause !== null &&
    typeof cause === "object" &&
    "message" in cause &&
    typeof (cause as DbFailure).message === "string"
      ? (cause as DbFailure).message
      : "unknown";
  return new AppError("DB_ERROR", `Supabase ${operation} failed.`, {
    retryable: true,
    context: { operation, reason },
    cause,
  });
}

function expect<T>(
  result: { data: T; error: DbFailure | null },
  operation: string,
): T {
  if (result.error) throw dbError(operation, result.error);
  return result.data;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export function createSupabaseMemoryService(): MemoryService {
  const client = getSupabaseAdmin();

  return {
    accounts: {
      async getOrCreateByPhone(phone) {
        const result = await client
          .from("users")
          .upsert({ phone }, { onConflict: "phone" })
          .select("*")
          .single();
        return mapUserRow(expect(result, "users.getOrCreateByPhone"));
      },
      async getById(userId) {
        const result = await client
          .from("users")
          .select("*")
          .eq("id", userId)
          .maybeSingle();
        const row = expect(result, "users.getById");
        return row ? mapUserRow(row) : null;
      },
      async setPlan(userId, plan) {
        const result = await client
          .from("users")
          .update({ plan, updated_at: new Date().toISOString() })
          .eq("id", userId)
          .select("*")
          .maybeSingle();
        const row = expect(result, "users.setPlan");
        return row ? mapUserRow(row) : null;
      },
    },

    conversation: {
      async append(input) {
        const result = await client
          .from("messages")
          .insert({
            user_id: input.user_id,
            role: input.role,
            content: input.content,
            trace_id: input.trace_id,
          })
          .select("*")
          .single();
        return mapMessageRow(expect(result, "messages.append"));
      },
      async recent(userId, limit) {
        const capped = Math.max(0, Math.trunc(limit));
        const result = await client
          .from("messages")
          .select("*")
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(capped);
        const rows = expect(result, "messages.recent") as unknown[] | null;
        // Fetch newest first, return chronological like the in-memory impl.
        return (rows ?? []).map(mapMessageRow).reverse();
      },
      async clear(userId) {
        const result = await client
          .from("messages")
          .delete({ count: "exact" })
          .eq("user_id", userId);
        if (result.error) throw dbError("messages.clear", result.error);
        return result.count ?? 0;
      },
    },

    people: {
      async upsert(input) {
        const timestamp = new Date().toISOString();
        const row = {
          user_id: input.user_id,
          display_name: input.display_name,
          role: input.role ?? null,
          preferences: [...input.preferences],
          notes: [...input.notes],
          last_interaction_at: input.last_interaction_at,
          open_items: [...input.open_items],
          updated_at: timestamp,
        };

        if (input.id) {
          const updated = await client
            .from("people")
            .update(row)
            .eq("id", input.id)
            .eq("user_id", input.user_id)
            .select("*")
            .maybeSingle();
          const updatedRow = expect(updated, "people.upsert");
          if (updatedRow) return mapPersonRow(updatedRow);

          // Not owned by this user: insert with the requested id. A unique
          // violation (id owned by someone else) surfaces as DB_ERROR.
          const inserted = await client
            .from("people")
            .insert({ ...row, id: input.id })
            .select("*")
            .single();
          return mapPersonRow(expect(inserted, "people.upsert"));
        }

        const inserted = await client.from("people").insert(row).select("*").single();
        return mapPersonRow(expect(inserted, "people.upsert"));
      },
      async list(userId, query) {
        let request = client.from("people").select("*").eq("user_id", userId);
        const search = query?.trim();
        if (search) request = request.ilike("display_name", `%${escapeLike(search)}%`);
        const result = await request
          .order("created_at", { ascending: true })
          .order("id", { ascending: true });
        const rows = expect(result, "people.list") as unknown[] | null;
        return (rows ?? []).map(mapPersonRow);
      },
      async get(userId, id) {
        const result = await client
          .from("people")
          .select("*")
          .eq("user_id", userId)
          .eq("id", id)
          .maybeSingle();
        const row = expect(result, "people.get");
        return row ? mapPersonRow(row) : null;
      },
      async remove(userId, id) {
        const result = await client
          .from("people")
          .delete()
          .eq("id", id)
          .eq("user_id", userId)
          .select("id");
        const rows = expect(result, "people.remove") as Array<{ id: string }> | null;
        return (rows ?? []).length > 0;
      },
    },

    commitments: {
      async create(input) {
        const timestamp = new Date().toISOString();
        const row = {
          user_id: input.user_id,
          title: input.title,
          person_ref: input.person_ref ?? null,
          direction: input.direction,
          due_at: input.due_at ?? null,
          status: "open",
          source_context: input.source_context,
          snoozed_until: null,
          updated_at: timestamp,
        };
        const result = await client.from("commitments").insert(row).select("*").single();
        return mapCommitmentRow(expect(result, "commitments.create"));
      },
      async update(userId, id, patch) {
        const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (patch.title !== undefined) row.title = patch.title;
        if (patch.person_ref !== undefined) row.person_ref = patch.person_ref;
        if (patch.direction !== undefined) row.direction = patch.direction;
        if (patch.due_at !== undefined) row.due_at = patch.due_at;
        if (patch.status !== undefined) row.status = patch.status;
        if (patch.snoozed_until !== undefined) row.snoozed_until = patch.snoozed_until;

        const result = await client
          .from("commitments")
          .update(row)
          .eq("id", id)
          .eq("user_id", userId)
          .select("*")
          .maybeSingle();
        const updated = expect(result, "commitments.update");
        return updated ? mapCommitmentRow(updated) : null;
      },
      async get(userId, id) {
        const result = await client
          .from("commitments")
          .select("*")
          .eq("user_id", userId)
          .eq("id", id)
          .maybeSingle();
        const row = expect(result, "commitments.get");
        return row ? mapCommitmentRow(row) : null;
      },
      async list(userId, filter) {
        let request = client.from("commitments").select("*").eq("user_id", userId);
        if (filter?.status) request = request.eq("status", filter.status);
        if (filter?.dueBefore) request = request.lte("due_at", filter.dueBefore);
        const result = await request
          .order("due_at", { ascending: true, nullsFirst: false })
          .order("created_at", { ascending: true })
          .order("id", { ascending: true });
        const rows = expect(result, "commitments.list") as unknown[] | null;
        return (rows ?? []).map(mapCommitmentRow);
      },
      async remove(userId, id) {
        const result = await client
          .from("commitments")
          .delete()
          .eq("id", id)
          .eq("user_id", userId)
          .select("id");
        const rows = expect(result, "commitments.remove") as Array<{ id: string }> | null;
        return (rows ?? []).length > 0;
      },
    },

    preferences: {
      async list(userId) {
        const result = await client
          .from("preferences")
          .select("*")
          .eq("user_id", userId)
          .order("key", { ascending: true });
        const rows = expect(result, "preferences.list") as unknown[] | null;
        return (rows ?? []).map(mapPreferenceRow);
      },
      async get(userId, key) {
        const result = await client
          .from("preferences")
          .select("*")
          .eq("user_id", userId)
          .eq("key", key)
          .maybeSingle();
        const row = expect(result, "preferences.get");
        return row ? mapPreferenceRow(row) : null;
      },
      async set(userId, key, value) {
        const result = await client
          .from("preferences")
          .upsert(
            { user_id: userId, key, value, updated_at: new Date().toISOString() },
            { onConflict: "user_id,key" },
          )
          .select("*")
          .single();
        return mapPreferenceRow(expect(result, "preferences.set"));
      },
      async remove(userId, key) {
        const result = await client
          .from("preferences")
          .delete()
          .eq("user_id", userId)
          .eq("key", key)
          .select("key");
        const rows = expect(result, "preferences.remove") as Array<{ key: string }> | null;
        return (rows ?? []).length > 0;
      },
    },
  };
}

function toApprovalRow(row: ActionApproval): Record<string, unknown> {
  return {
    approval_id: row.approval_id,
    user_id: row.user_id,
    action_type: row.action_type,
    preview_summary: row.preview_summary,
    expires_at: row.expires_at,
    status: row.status,
    action_payload: row.action_payload ?? null,
    created_at: row.created_at,
    resolved_at: row.resolved_at,
  };
}

export function createSupabaseApprovalStore(): ApprovalStore {
  const client = getSupabaseAdmin();

  return {
    async insert(row) {
      const result = await client
        .from("action_approvals")
        .insert(toApprovalRow(row))
        .select("*")
        .single();
      return mapApprovalRow(expect(result, "action_approvals.insert"));
    },
    async get(userId, approvalId) {
      const result = await client
        .from("action_approvals")
        .select("*")
        .eq("approval_id", approvalId)
        .eq("user_id", userId)
        .maybeSingle();
      const row = expect(result, "action_approvals.get");
      return row ? mapApprovalRow(row) : null;
    },
    async listPending(userId) {
      const result = await client
        .from("action_approvals")
        .select("*")
        .eq("user_id", userId)
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .order("approval_id", { ascending: false });
      const rows = expect(result, "action_approvals.listPending") as unknown[] | null;
      return (rows ?? []).map(mapApprovalRow);
    },
    async setStatus(userId, approvalId, status, resolvedAt) {
      const result = await client
        .from("action_approvals")
        .update({ status, resolved_at: resolvedAt })
        .eq("approval_id", approvalId)
        .eq("user_id", userId)
        .eq("status", "pending")
        .select("*")
        .maybeSingle();
      const row = expect(result, "action_approvals.setStatus");
      return row ? mapApprovalRow(row) : null;
    },
    async expireOverdue(nowIso, userId) {
      let request = client
        .from("action_approvals")
        .update({ status: "expired", resolved_at: nowIso }, { count: "exact" })
        .eq("status", "pending")
        .lte("expires_at", nowIso);
      if (userId !== undefined) request = request.eq("user_id", userId);
      const result = await request;
      if (result.error) throw dbError("action_approvals.expireOverdue", result.error);
      return result.count ?? 0;
    },
  };
}

export function createSupabaseApprovalService(): ApprovalService {
  return createApprovalService(createSupabaseApprovalStore());
}
