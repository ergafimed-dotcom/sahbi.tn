/**
 * WhatsApp Service-message quota monitoring (Meta pricing, Oct 2026).
 *
 * Meta gives 1000 free Service messages per month per WhatsApp Business
 * number since 2026-10-01. After that each delivered Service message is
 * billed, and without a payment method Meta stops delivering them. Delivery
 * status callbacks carry a `pricing` object (`category`, `billable`,
 * `pricing_model`); we already store the raw callback in
 * `whatsapp_message_statuses.raw`, so the monthly usage is computed from
 * our own rows with no extra Meta call.
 *
 * `summarizeServiceUsage` is pure and unit-tested.
 */

import { getSupabaseAdmin } from "@/lib/supabase/client";

export const SERVICE_MONTHLY_FREE_LIMIT = 1000;
export const DEFAULT_SERVICE_ALERT_THRESHOLD = 900;
/** Tunisia has no DST: fixed UTC+1 keeps month boundaries simple. */
const TUNIS_OFFSET_MS = 60 * 60 * 1000;

export interface StatusPricing {
  category: string | null;
  /** `true` = billed by Meta, `false` = free (inside allowance), null = unknown. */
  billable: boolean | null;
  pricingModel: string | null;
}

export interface ServiceUsageRow {
  wa_message_id: string;
  status: string;
  raw: unknown;
  occurred_at?: string | null;
}

export interface ServiceQuotaUsage {
  /** Billing month, YYYY-MM (Africa/Tunis). */
  month: string;
  /** First instant of the billing month (Tunis). */
  monthStart: string;
  /** Unique delivered wamids counted for Service this month. */
  serviceDelivered: number;
  /** Service messages Meta marked as not billed (free allowance). */
  freeService: number;
  /** Service messages Meta marked as billed (allowance already used up). */
  billableService: number;
  /** Delivered messages in another pricing category (utility/marketing...). */
  otherCategories: number;
  /** Delivered messages without a pricing category (older callbacks). */
  unknownCategory: number;
  limit: number;
  remaining: number;
  alertThreshold: number;
  nearLimit: boolean;
  overLimit: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads Meta's `pricing` block from a stored status callback. */
export function parseStatusPricing(raw: unknown): StatusPricing {
  const pricing =
    isRecord(raw) && isRecord(raw.pricing) ? raw.pricing : null;
  if (!pricing) return { category: null, billable: null, pricingModel: null };
  const category =
    typeof pricing.category === "string" && pricing.category.trim().length > 0
      ? pricing.category.trim().toLowerCase()
      : null;
  const billable =
    typeof pricing.billable === "boolean" ? pricing.billable : null;
  const pricingModel =
    typeof pricing.pricing_model === "string" && pricing.pricing_model.trim().length > 0
      ? pricing.pricing_model.trim()
      : null;
  return { category, billable, pricingModel };
}

/** First instant of the billing month containing `now`, in Africa/Tunis. */
export function monthStartTunis(now: Date = new Date()): Date {
  const shifted = new Date(now.getTime() + TUNIS_OFFSET_MS);
  return new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - TUNIS_OFFSET_MS,
  );
}

export function billingMonthTunis(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + TUNIS_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
}

function nonNegativeInt(value: unknown, fallback: number): number {
  const parsed = typeof value === "string" ? Number.parseInt(value, 10) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed >= 0
    ? Math.floor(parsed)
    : fallback;
}

/**
 * Counts unique delivered Service messages for the current billing month and
 * flags when the 1000 free allowance is close or exhausted.
 */
export function summarizeServiceUsage(
  rows: readonly ServiceUsageRow[],
  options: {
    now?: Date;
    limit?: number;
    alertThreshold?: number;
  } = {},
): ServiceQuotaUsage {
  const now = options.now ?? new Date();
  const monthStart = monthStartTunis(now);
  const monthStartIso = monthStart.toISOString();
  const limit = options.limit ?? SERVICE_MONTHLY_FREE_LIMIT;
  const alertThreshold =
    options.alertThreshold ?? Math.min(DEFAULT_SERVICE_ALERT_THRESHOLD, limit);

  // One wamid can have several delivered callbacks: count it once.
  const seen = new Set<string>();
  let serviceDelivered = 0;
  let freeService = 0;
  let billableService = 0;
  let otherCategories = 0;
  let unknownCategory = 0;

  for (const row of rows) {
    if (row.status !== "delivered") continue;
    if (!row.wa_message_id || seen.has(row.wa_message_id)) continue;
    if (row.occurred_at) {
      const at = Date.parse(row.occurred_at);
      if (Number.isFinite(at) && at < monthStart.getTime()) continue;
    }
    seen.add(row.wa_message_id);
    const pricing = parseStatusPricing(row.raw);
    if (pricing.category === "service") {
      serviceDelivered += 1;
      if (pricing.billable === true) billableService += 1;
      else freeService += 1;
    } else if (pricing.category) {
      otherCategories += 1;
    } else {
      unknownCategory += 1;
    }
  }

  const remaining = Math.max(0, limit - serviceDelivered);
  return {
    month: billingMonthTunis(now),
    monthStart: monthStartIso,
    serviceDelivered,
    freeService,
    billableService,
    otherCategories,
    unknownCategory,
    limit,
    remaining,
    alertThreshold,
    nearLimit: serviceDelivered >= alertThreshold && serviceDelivered < limit,
    overLimit: serviceDelivered >= limit,
  };
}

/** Reads the current month's delivered statuses and summarizes them. */
export async function readMonthlyServiceUsage(
  options: { now?: Date; limit?: number; alertThreshold?: number } = {},
): Promise<ServiceQuotaUsage> {
  const now = options.now ?? new Date();
  const monthStart = monthStartTunis(now);
  const alertThreshold = nonNegativeInt(
    process.env.WHATSAPP_SERVICE_QUOTA_ALERT,
    Math.min(DEFAULT_SERVICE_ALERT_THRESHOLD, options.limit ?? SERVICE_MONTHLY_FREE_LIMIT),
  );
  const { data, error } = await getSupabaseAdmin()
    .from("whatsapp_message_statuses")
    .select("wa_message_id,status,raw,occurred_at")
    .eq("status", "delivered")
    .gte("occurred_at", monthStart.toISOString())
    .limit(5000);
  if (error) throw new Error(error.message);
  return summarizeServiceUsage((data ?? []) as ServiceUsageRow[], {
    now,
    ...(options.limit !== undefined ? { limit: options.limit } : {}),
    alertThreshold,
  });
}
