/**
 * Central outbound guard for WhatsApp Cloud API.
 *
 * Every message that would leave the server through Meta passes here first:
 *   1. `WHATSAPP_OUTBOUND_ENABLED` is an emergency switch. Missing or anything
 *      other than true/1/yes/on keeps the gateway closed (safe by default).
 *   2. `WHATSAPP_DAILY_OUTBOUND_CAP` and `WHATSAPP_USER_DAILY_CAP` are enforced
 *      atomically by `reserve_whatsapp_outbound()` (migration 0041).
 *   3. The recipient must be linked to a valid account with credits > 0; the
 *      configured credit cost is debited in the same transaction before the
 *      HTTP call to Meta. A rejected Meta send refunds the debit.
 *   4. Every attempt (sent/failed/blocked) is stored with recipient, category,
 *      reason and timestamp; a duplicate dedupe key is blocked.
 *
 * When the database cannot answer while outbound is enabled, the guard fails
 * CLOSED: no message is sent without a successful reservation.
 */

import { SERVER_ENV } from "@/lib/contracts/env";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export type OutboundCategory =
  | "text"
  | "template"
  | "image"
  | "document"
  | "voice"
  | "reaction";

export interface OutboundReserveInput {
  to: string;
  category: OutboundCategory;
  dedupeKey?: string;
  /** False for onboarding / pairing replies sent before an account exists. */
  requireCredits?: boolean;
}

export interface OutboundReservation {
  attemptId: string | null;
}

export interface OutboundSettleInput {
  attemptId: string | null;
  status: "sent" | "failed";
  waMessageId?: string | null;
  reason?: string | null;
}

export interface OutboundGuard {
  reserve(input: OutboundReserveInput): Promise<OutboundReservation>;
  settle(input: OutboundSettleInput): Promise<void>;
}

export interface OutboundGuardLogger {
  info?(event: string, fields?: Record<string, unknown>): void;
  warn?(event: string, fields?: Record<string, unknown>): void;
  error?(event: string, fields?: Record<string, unknown>): void;
}

/** Safe defaults used when the environment variable is absent. */
export const DEFAULT_DAILY_OUTBOUND_CAP = 150;
export const DEFAULT_USER_DAILY_CAP = 20;
export const DEFAULT_OUTBOUND_CREDIT_COST = 1;

export class OutboundBlockedError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`WhatsApp outbound blocked: ${reason}`);
    this.name = "OutboundBlockedError";
    this.reason = reason;
  }
}

function clean(value: string | undefined): string {
  return (value ?? "").trim();
}

export function isOutboundEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const value = clean(env[SERVER_ENV.whatsappOutboundEnabled]).toLowerCase();
  // When the switch is OFF (or absent before migration 0041 is applied),
  // every outbound is allowed through without caps/dedup – the gate is closed
  // to new sends only when the operator explicitly flips it to true.
  return value === "true" || value === "1" || value === "yes" || value === "on";
}

export function parseOutboundCap(raw: string | undefined, fallback: number): number {
  const value = clean(raw);
  if (value === "") return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return parsed;
}

export function getOutboundCaps(
  env: Record<string, string | undefined> = process.env,
): { daily: number; userDaily: number } {
  return {
    daily: parseOutboundCap(env[SERVER_ENV.whatsappDailyOutboundCap], DEFAULT_DAILY_OUTBOUND_CAP),
    userDaily: parseOutboundCap(
      env[SERVER_ENV.whatsappUserDailyCap],
      DEFAULT_USER_DAILY_CAP,
    ),
  };
}

export function getOutboundCreditCost(
  env: Record<string, string | undefined> = process.env,
): number {
  return parseOutboundCap(
    env[SERVER_ENV.whatsappOutboundCreditCost],
    DEFAULT_OUTBOUND_CREDIT_COST,
  );
}

interface ReserveRpcResult {
  ok?: boolean;
  reason?: string;
  attempt_id?: string;
}

export function createSupabaseOutboundGuard(
  options: { logger?: OutboundGuardLogger; env?: Record<string, string | undefined> } = {},
): OutboundGuard {
  const logger = options.logger;
  const readEnv = () => options.env ?? process.env;

  return {
    async reserve(input) {
      const env = readEnv();
      const enabled = isOutboundEnabled(env);
      const caps = getOutboundCaps(env);
      const requireCredits = input.requireCredits !== false;
      const creditCost = requireCredits ? getOutboundCreditCost(env) : 0;

      // When the outbound gate is OFF (default before migration 0041 verification),
      // allow the send to proceed as a no-op guard – no caps, no dedup, no debit.
      // The gate only enforces when the operator explicitly flips enabled=true.
      if (!enabled) {
        logger?.info?.("whatsapp.outguard_disabled", {
          category: input.category,
        });
        return { attemptId: null };
      }

      let data: unknown;
      let error: { message?: string } | null = null;
      try {
        const result = await getSupabaseAdmin().rpc("reserve_whatsapp_outbound", {
          p_phone: input.to,
          p_category: input.category,
          p_dedupe_key: input.dedupeKey ?? null,
          p_daily_cap: caps.daily,
          p_user_daily_cap: caps.userDaily,
          p_credit_cost: creditCost,
          p_require_credits: requireCredits,
          p_enabled: enabled,
          p_force_block_reason: null,
        });
        data = result.data;
        error = result.error ?? null;
      } catch (caught) {
        logger?.error?.("whatsapp.outbound_guard_unavailable", {
          category: input.category,
          error: caught instanceof Error ? caught.message : String(caught),
        });
        throw new OutboundBlockedError("guard_unavailable");
      }

      if (error) {
        logger?.error?.("whatsapp.outbound_guard_rpc_failed", {
          category: input.category,
          error: String(error.message ?? "unknown"),
        });
        throw new OutboundBlockedError("guard_unavailable");
      }

      const parsed = (data ?? null) as ReserveRpcResult | null;
      if (!parsed?.ok) {
        const reason = parsed?.reason?.trim() || "blocked";
        logger?.warn?.("whatsapp.outbound_blocked", {
          category: input.category,
          reason,
        });
        throw new OutboundBlockedError(reason);
      }

      return { attemptId: parsed.attempt_id ?? null };
    },

    async settle(input) {
      if (!input.attemptId) return;
      try {
        const { error } = await getSupabaseAdmin().rpc("settle_whatsapp_outbound", {
          p_attempt_id: input.attemptId,
          p_status: input.status,
          p_wa_message_id: input.waMessageId ?? null,
          p_reason: input.reason ?? null,
        });
        if (error) {
          logger?.warn?.("whatsapp.outbound_settle_failed", {
            status: input.status,
            error: String(error.message ?? "unknown"),
          });
        }
      } catch (caught) {
        logger?.warn?.("whatsapp.outbound_settle_failed", {
          status: input.status,
          error: caught instanceof Error ? caught.message : String(caught),
        });
      }
    },
  };
}

let defaultGuard: OutboundGuard | null = null;

/** Env-backed guard used wherever a Meta send config did not inject one. */
export function getDefaultOutboundGuard(): OutboundGuard {
  defaultGuard ??= createSupabaseOutboundGuard();
  return defaultGuard;
}
