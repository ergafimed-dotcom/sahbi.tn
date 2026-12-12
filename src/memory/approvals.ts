/**
 * Approval service core: one implementation of the pending -> approved /
 * rejected / expired lifecycle shared by the Supabase and in-memory stores, so
 * both backends behave identically by construction.
 */

import {
  APPROVAL_ACTION_TYPES,
  AppError,
  type ActionApproval,
  type ApprovalService,
} from "@/lib/contracts";

/**
 * Persistence operations an approval store must provide. Every read/write is
 * scoped to a user id (per-user isolation); `expireOverdue` without a user id
 * is the global maintenance sweep used by cron.
 */
export interface ApprovalStore {
  insert(row: ActionApproval): Promise<ActionApproval>;
  get(userId: string, approvalId: string): Promise<ActionApproval | null>;
  /** Pending approvals for one user, newest first. */
  listPending(userId: string): Promise<ActionApproval[]>;
  /** Transitions pending -> next; returns null when the row is not pending. */
  setStatus(
    userId: string,
    approvalId: string,
    status: "approved" | "rejected" | "expired",
    resolvedAt: string,
  ): Promise<ActionApproval | null>;
  /** Marks pending rows whose expiry is <= now as expired; returns the count. */
  expireOverdue(nowIso: string, userId?: string): Promise<number>;
}

function newApprovalId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  return `approval_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function isExpired(expiresAt: string, nowIso: string): boolean {
  const expiry = Date.parse(expiresAt);
  const now = Date.parse(nowIso);
  // An unparseable expiry is treated as already expired: fail closed.
  if (Number.isNaN(expiry) || Number.isNaN(now)) return true;
  return expiry <= now;
}

/** Builds an ApprovalService from a persistence store. */
export function createApprovalService(store: ApprovalStore): ApprovalService {
  return {
    async request(input) {
      if (
        !(APPROVAL_ACTION_TYPES as readonly string[]).includes(input.action_type)
      ) {
        throw new AppError("MALFORMED_PAYLOAD", "Unknown approval action_type.", {
          context: { action_type: input.action_type },
        });
      }
      if (Number.isNaN(Date.parse(input.expires_at))) {
        throw new AppError("MALFORMED_PAYLOAD", "Approval expires_at must be an ISO timestamp.", {
          context: { expires_at: input.expires_at },
        });
      }

      const row: ActionApproval = {
        approval_id: newApprovalId(),
        user_id: input.user_id,
        action_type: input.action_type,
        preview_summary: input.preview_summary,
        expires_at: input.expires_at,
        status: "pending",
        created_at: new Date().toISOString(),
        resolved_at: null,
      };
      if (input.action_payload !== undefined) {
        row.action_payload = structuredClone(input.action_payload);
      }
      return store.insert(row);
    },

    async get(userId, approvalId) {
      return store.get(userId, approvalId);
    },

    async findPending(userId) {
      const now = new Date().toISOString();
      await store.expireOverdue(now, userId);
      const pending = await store.listPending(userId);
      return pending.find((row) => !isExpired(row.expires_at, now)) ?? null;
    },

    async resolve(userId, approvalId, status) {
      const row = await store.get(userId, approvalId);
      if (!row || row.status !== "pending") return null;

      const now = new Date().toISOString();
      if (isExpired(row.expires_at, now)) {
        await store.setStatus(userId, approvalId, "expired", now);
        return null;
      }
      return store.setStatus(userId, approvalId, status, now);
    },

    async expire(now) {
      if (Number.isNaN(Date.parse(now))) {
        throw new AppError("MALFORMED_PAYLOAD", "expire(now) requires an ISO timestamp.");
      }
      return store.expireOverdue(new Date(Date.parse(now)).toISOString());
    },
  };
}
