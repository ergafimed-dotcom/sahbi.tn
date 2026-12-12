/**
 * Human-in-the-Loop contract: any external, financial or social action the
 * agent wants to perform must first become an ActionApproval with status
 * "pending" and be explicitly approved by the user.
 */

export const APPROVAL_ACTION_TYPES = [
  "send_message",
  "schedule_event",
  "make_payment",
  "external_api",
  "social_post",
] as const;
export type ApprovalActionType = (typeof APPROVAL_ACTION_TYPES)[number];

export const APPROVAL_STATUSES = ["pending", "approved", "rejected", "expired"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export interface ActionApproval {
  approval_id: string;
  user_id: string;
  action_type: ApprovalActionType;
  /** Human-readable summary shown to the user before execution. */
  preview_summary: string;
  /** ISO-8601 expiry; pending approvals past it become "expired". */
  expires_at: string;
  status: ApprovalStatus;
  /**
   * Non-secret data needed to execute the action once approved.
   * Never store tokens, credentials or full payment data here.
   */
  action_payload?: Record<string, unknown>;
  created_at: string;
  resolved_at: string | null;
}

export function isApprovalStatus(value: unknown): value is ApprovalStatus {
  return typeof value === "string" && (APPROVAL_STATUSES as readonly string[]).includes(value);
}

/** Default lifetime of a pending approval (15 minutes). */
export const APPROVAL_TTL_MS = 15 * 60 * 1000;
