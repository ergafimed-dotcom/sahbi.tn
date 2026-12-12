/**
 * Commitment / open-loop contract (single source of truth).
 * A commitment is something the user owes, is waiting on, or asked Sahbi to
 * remind them about.
 */

export const COMMITMENT_DIRECTIONS = ["i_owe", "waiting_on_them", "reminder"] as const;
export type CommitmentDirection = (typeof COMMITMENT_DIRECTIONS)[number];

export const COMMITMENT_STATUSES = [
  "open",
  "waiting",
  "snoozed",
  "completed",
  "cancelled",
] as const;
export type CommitmentStatus = (typeof COMMITMENT_STATUSES)[number];

export interface Commitment {
  id: string;
  user_id: string;
  title: string;
  /** Person profile id when the commitment involves someone. */
  person_ref?: string;
  direction: CommitmentDirection;
  /** ISO-8601 due date, or null when there is no deadline. */
  due_at: string | null;
  status: CommitmentStatus;
  /** Where it came from: message excerpt, digest, manual edit... */
  source_context: string;
  /** Set while status === "snoozed". */
  snoozed_until?: string | null;
  created_at: string;
  updated_at: string;
}

export function isCommitmentDirection(value: unknown): value is CommitmentDirection {
  return (
    typeof value === "string" &&
    (COMMITMENT_DIRECTIONS as readonly string[]).includes(value)
  );
}

export function isCommitmentStatus(value: unknown): value is CommitmentStatus {
  return (
    typeof value === "string" && (COMMITMENT_STATUSES as readonly string[]).includes(value)
  );
}
