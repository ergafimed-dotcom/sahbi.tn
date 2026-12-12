/**
 * Core domain contracts shared by every layer (webhook, agent, persistence, UI).
 * This file must stay isomorphic: no Node APIs, no process.env, no server-only imports.
 */

export const PLANS = ["free", "pro"] as const;
export type Plan = (typeof PLANS)[number];

export const MESSAGE_ROLES = ["user", "assistant"] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

export interface User {
  id: string;
  /** E.164 phone number, e.g. +21650123456. */
  phone: string;
  plan: Plan;
  createdAt: string;
}

export interface ConversationMessage {
  id: string;
  userId: string;
  /** Meta WhatsApp message id. Null for assistant replies. */
  waMessageId: string | null;
  role: MessageRole;
  content: string;
  model: string | null;
  createdAt: string;
}

export interface UsageDecision {
  allowed: boolean;
  /** Messages used today after the atomic increment attempt. */
  count: number;
  limit: number;
  plan: Plan;
  /** YYYY-MM-DD in the Africa/Tunis timezone. */
  usageDate: string;
}

/** Number of previous messages sent to the model as context. */
export const HISTORY_WINDOW = 8;

export const DEFAULT_TIMEZONE = "Africa/Tunis";

/** Plan limits are defaults only; the environment can override them. */
export const DEFAULT_PLAN_LIMITS: Record<Plan, number> = {
  free: 15,
  pro: 150,
};

/**
 * Soft fair-use warning for Pro users, in messages per day.
 * The hard cap remains DEFAULT_PLAN_LIMITS.pro (or PRO_DAILY_LIMIT).
 */
export const PRO_FAIR_USE_WARNING_THRESHOLD = 120;

export function isPlan(value: unknown): value is Plan {
  return typeof value === "string" && (PLANS as readonly string[]).includes(value);
}
