/**
 * In-memory implementations of the memory ports. Used by tests and local dev.
 *
 * Semantics mirror the Supabase implementation:
 * - every collection is partitioned by user id (per-user isolation);
 * - ids are UUIDs; timestamps are ISO strings;
 * - callers only ever receive deep clones, so mutating a returned object can
 *   never corrupt stored state.
 */

import {
  AppError,
  type ActionApproval,
  type ApprovalService,
  type Commitment,
  type CommitmentPatch,
  type ConversationTurn,
  type MemoryService,
  type PersonProfile,
  type Preference,
  type User,
} from "@/lib/contracts";

import { createApprovalService, type ApprovalStore } from "./approvals";

function newId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  return `id_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function userMap<T>(store: Map<string, Map<string, T>>, userId: string): Map<string, T> {
  let map = store.get(userId);
  if (!map) {
    map = new Map<string, T>();
    store.set(userId, map);
  }
  return map;
}

function byTimestamp(a: string, b: string): number {
  return Date.parse(a) - Date.parse(b);
}

export function createInMemoryMemoryService(): MemoryService {
  const accountsByPhone = new Map<string, User>();
  const accountsById = new Map<string, User>();
  const conversation = new Map<string, ConversationTurn[]>();
  const people = new Map<string, Map<string, PersonProfile>>();
  const commitments = new Map<string, Map<string, Commitment>>();
  const preferences = new Map<string, Map<string, Preference>>();

  return {
    accounts: {
      async getOrCreateByPhone(phone) {
        const existing = accountsByPhone.get(phone);
        if (existing) return clone(existing);
        const user: User = { id: newId(), phone, plan: "free", createdAt: nowIso() };
        accountsByPhone.set(phone, user);
        accountsById.set(user.id, user);
        return clone(user);
      },
      async getById(userId) {
        const user = accountsById.get(userId);
        return user ? clone(user) : null;
      },
      async setPlan(userId, plan) {
        const user = accountsById.get(userId);
        if (!user) return null;
        const updated: User = { ...user, plan };
        accountsById.set(userId, updated);
        accountsByPhone.set(updated.phone, updated);
        return clone(updated);
      },
    },

    conversation: {
      async append(input) {
        const turn: ConversationTurn = {
          id: newId(),
          user_id: input.user_id,
          role: input.role,
          content: input.content,
          trace_id: input.trace_id,
          created_at: nowIso(),
        };
        const turns = conversation.get(input.user_id) ?? [];
        turns.push(turn);
        conversation.set(input.user_id, turns);
        return clone(turn);
      },
      async recent(userId, limit) {
        const turns = conversation.get(userId) ?? [];
        const capped = Math.max(0, Math.trunc(limit));
        // Most recent `limit` turns, returned in chronological order.
        return clone(capped === 0 ? [] : turns.slice(-capped));
      },
      async clear(userId) {
        const turns = conversation.get(userId) ?? [];
        conversation.delete(userId);
        return turns.length;
      },
    },

    people: {
      async upsert(input) {
        const map = userMap(people, input.user_id);
        const timestamp = nowIso();
        const id = input.id ?? newId();

        const existing = map.get(id);
        if (!existing) {
          if (input.id) {
            // Match the database unique constraint: an id owned by another
            // user can never be stolen or overwritten.
            for (const [owner, rows] of people) {
              if (owner !== input.user_id && rows.has(id)) {
                throw new AppError("DB_ERROR", "Person id already belongs to another user.", {
                  context: { person_id: id },
                });
              }
            }
          }
          const created: PersonProfile = {
            id,
            user_id: input.user_id,
            display_name: input.display_name,
            preferences: [...input.preferences],
            notes: [...input.notes],
            last_interaction_at: input.last_interaction_at,
            open_items: [...input.open_items],
            created_at: timestamp,
            updated_at: timestamp,
          };
          if (input.role !== undefined) created.role = input.role;
          map.set(id, created);
          return clone(created);
        }

        const updated: PersonProfile = {
          ...existing,
          display_name: input.display_name,
          preferences: [...input.preferences],
          notes: [...input.notes],
          last_interaction_at: input.last_interaction_at,
          open_items: [...input.open_items],
          updated_at: timestamp,
        };
        if (input.role === undefined) delete updated.role;
        else updated.role = input.role;
        map.set(id, updated);
        return clone(updated);
      },
      async list(userId, query) {
        const needle = query?.trim().toLowerCase();
        return [...(people.get(userId)?.values() ?? [])]
          .filter(
            (person) =>
              !needle || person.display_name.toLowerCase().includes(needle),
          )
          .sort(
            (a, b) =>
              byTimestamp(a.created_at, b.created_at) || a.id.localeCompare(b.id),
          )
          .map(clone);
      },
      async get(userId, id) {
        const person = people.get(userId)?.get(id);
        return person ? clone(person) : null;
      },
      async remove(userId, id) {
        return people.get(userId)?.delete(id) ?? false;
      },
    },

    commitments: {
      async create(input) {
        const timestamp = nowIso();
        const commitment: Commitment = {
          id: newId(),
          user_id: input.user_id,
          title: input.title,
          direction: input.direction,
          due_at: input.due_at ?? null,
          status: "open",
          source_context: input.source_context,
          snoozed_until: null,
          created_at: timestamp,
          updated_at: timestamp,
        };
        if (input.person_ref !== undefined) commitment.person_ref = input.person_ref;
        userMap(commitments, input.user_id).set(commitment.id, commitment);
        return clone(commitment);
      },
      async update(userId, id, patch) {
        const map = userMap(commitments, userId);
        const existing = map.get(id);
        if (!existing) return null;

        const next: Commitment = { ...existing, updated_at: nowIso() };
        applyCommitmentPatch(next, patch);
        map.set(id, next);
        return clone(next);
      },
      async get(userId, id) {
        const commitment = commitments.get(userId)?.get(id);
        return commitment ? clone(commitment) : null;
      },
      async list(userId, filter) {
        const rows = [...(commitments.get(userId)?.values() ?? [])];
        const dueBefore = filter?.dueBefore ? Date.parse(filter.dueBefore) : null;
        return rows
          .filter((row) => (filter?.status ? row.status === filter.status : true))
          .filter((row) => {
            if (dueBefore === null) return true;
            if (row.due_at === null) return false;
            const due = Date.parse(row.due_at);
            return !Number.isNaN(due) && due <= dueBefore;
          })
          .sort((a, b) => {
            // due_at ascending with nulls last, then created_at, then id.
            if (a.due_at === null && b.due_at !== null) return 1;
            if (a.due_at !== null && b.due_at === null) return -1;
            if (a.due_at !== null && b.due_at !== null) {
              const diff = byTimestamp(a.due_at, b.due_at);
              if (diff !== 0) return diff;
            }
            return byTimestamp(a.created_at, b.created_at) || a.id.localeCompare(b.id);
          })
          .map(clone);
      },
      async remove(userId, id) {
        return commitments.get(userId)?.delete(id) ?? false;
      },
    },

    preferences: {
      async list(userId) {
        return [...(preferences.get(userId)?.values() ?? [])]
          .sort((a, b) => a.key.localeCompare(b.key))
          .map(clone);
      },
      async get(userId, key) {
        const preference = preferences.get(userId)?.get(key);
        return preference ? clone(preference) : null;
      },
      async set(userId, key, value) {
        const row: Preference = { user_id: userId, key, value, updated_at: nowIso() };
        userMap(preferences, userId).set(key, row);
        return clone(row);
      },
      async remove(userId, key) {
        return preferences.get(userId)?.delete(key) ?? false;
      },
    },
  };
}

function applyCommitmentPatch(target: Commitment, patch: CommitmentPatch): void {
  if (patch.title !== undefined) target.title = patch.title;
  if (patch.person_ref !== undefined) target.person_ref = patch.person_ref;
  if (patch.direction !== undefined) target.direction = patch.direction;
  if (patch.due_at !== undefined) target.due_at = patch.due_at;
  if (patch.status !== undefined) target.status = patch.status;
  if (patch.snoozed_until !== undefined) target.snoozed_until = patch.snoozed_until;
}

function compareApprovals(a: { created_at: string; approval_id: string }, b: { created_at: string; approval_id: string }): number {
  // Newest first, matching the Supabase order(created_at desc, approval_id desc).
  return byTimestamp(b.created_at, a.created_at) || b.approval_id.localeCompare(a.approval_id);
}

export function createInMemoryApprovalStore(): ApprovalStore {
  const rows = new Map<string, ActionApproval>();

  return {
    async insert(row) {
      const stored = clone(row);
      rows.set(stored.approval_id, stored);
      return clone(stored);
    },
    async get(userId, approvalId) {
      const row = rows.get(approvalId);
      if (!row || row.user_id !== userId) return null;
      return clone(row);
    },
    async listPending(userId) {
      return [...rows.values()]
        .filter((row) => row.user_id === userId && row.status === "pending")
        .sort(compareApprovals)
        .map(clone);
    },
    async setStatus(userId, approvalId, status, resolvedAt) {
      const row = rows.get(approvalId);
      if (!row || row.user_id !== userId || row.status !== "pending") return null;
      const updated: ActionApproval = { ...row, status, resolved_at: resolvedAt };
      rows.set(approvalId, updated);
      return clone(updated);
    },
    async expireOverdue(nowIsoValue, userId) {
      const now = Date.parse(nowIsoValue);
      let count = 0;
      for (const [key, row] of rows) {
        if (row.status !== "pending") continue;
        if (userId !== undefined && row.user_id !== userId) continue;
        const expiry = Date.parse(row.expires_at);
        if (Number.isNaN(expiry) || expiry <= now) {
          rows.set(key, { ...row, status: "expired", resolved_at: nowIsoValue });
          count += 1;
        }
      }
      return count;
    },
  };
}

export function createInMemoryApprovalService(): ApprovalService {
  return createApprovalService(createInMemoryApprovalStore());
}
