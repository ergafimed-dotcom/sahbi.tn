/**
 * Turns stored rows into the follow-up executor's target state.
 *
 * Pure mapping, so every status (including the honest `untrackable`) is
 * unit-tested without a database. The Supabase queries stay in the route.
 */

import type { FollowUpTarget, FollowUpTargetState } from "./follow-up";

export interface FollowUpJobRowState {
  status: string;
  last_error?: string | null;
}

export interface FollowUpCommitmentRowState {
  status: string;
}

export interface FollowUpTargetSource {
  getJob(id: string): Promise<FollowUpJobRowState | null>;
  getCommitment(id: string): Promise<FollowUpCommitmentRowState | null>;
}

export function mapJobRow(row: FollowUpJobRowState | null): FollowUpTargetState {
  if (!row) return { status: "untrackable" };
  if (row.status === "done") return { status: "done" };
  if (row.status === "failed") {
    return { status: "failed", ...(row.last_error ? { reason: row.last_error } : {}) };
  }
  if (row.status === "cancelled") return { status: "cancelled" };
  // running means something really moved; pending has no signal yet.
  return { status: "pending", progress: row.status === "running" ? "some" : "none" };
}

export function mapCommitmentRow(row: FollowUpCommitmentRowState | null): FollowUpTargetState {
  if (!row) return { status: "untrackable" };
  if (row.status === "completed") return { status: "done" };
  if (row.status === "cancelled") return { status: "cancelled" };
  return { status: "pending", progress: "none" };
}

/**
 * One reader for every target kind. `action` has no completion record today:
 * it is answered honestly as untrackable instead of inventing a deadline.
 */
export function createFollowUpTargetReader(
  source: FollowUpTargetSource,
): (target: FollowUpTarget) => Promise<FollowUpTargetState> {
  return async (target) => {
    if (target.kind === "job") return mapJobRow(await source.getJob(target.id));
    if (target.kind === "commitment") {
      return mapCommitmentRow(await source.getCommitment(target.id));
    }
    return { status: "untrackable" };
  };
}
