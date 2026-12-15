/**
 * Supabase-backed voice allowance. Every operation is one atomic RPC defined
 * in supabase/migrations/0030_voice_reply_budget.sql: the claim locks the row
 * and never grants more than what is left, the settlement refunds the unused
 * reservation. The service-role key never leaves the server.
 */

import { AppError } from "@/lib/contracts/errors";
import type { VoiceBudget } from "@/lib/contracts/voice";
import { getSupabaseAdmin } from "@/lib/supabase/client";

import { voiceBudget } from "./plan";

export interface VoiceClaim {
  grantedSeconds: number;
  budget: VoiceBudget;
}

export interface VoiceBudgetStore {
  status(userId: string): Promise<VoiceBudget>;
  /** Reserves up to `seconds`; the grant can be smaller (or zero). */
  claim(userId: string, seconds: number): Promise<VoiceClaim>;
  /** Refunds `reserved - actual` after synthesis. */
  settle(userId: string, reservedSeconds: number, actualSeconds: number): Promise<VoiceBudget>;
}

interface BudgetPayload {
  total_seconds?: unknown;
  used_seconds?: unknown;
  granted_seconds?: unknown;
}

function toNumber(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toBudget(payload: BudgetPayload | null): VoiceBudget {
  if (!payload) {
    throw new AppError("DB_ERROR", "Voice budget RPC returned no payload.");
  }
  return voiceBudget(toNumber(payload.total_seconds), toNumber(payload.used_seconds));
}

export function createSupabaseVoiceBudgetStore(): VoiceBudgetStore {
  async function rpc(fn: string, args: Record<string, unknown>): Promise<BudgetPayload> {
    const { data, error } = await getSupabaseAdmin().rpc(fn, args);
    if (error) {
      throw new AppError("DB_ERROR", "Voice budget operation failed.", {
        context: { rpc: fn, code: error.code },
        cause: error,
      });
    }
    return data as BudgetPayload;
  }

  return {
    async status(userId) {
      return toBudget(await rpc("voice_budget_status", { p_user_id: userId }));
    },

    async claim(userId, seconds) {
      const payload = await rpc("voice_budget_claim", {
        p_user_id: userId,
        p_seconds: Math.max(0, seconds),
      });
      return {
        grantedSeconds: Math.max(0, toNumber(payload.granted_seconds)),
        budget: toBudget(payload),
      };
    },

    async settle(userId, reservedSeconds, actualSeconds) {
      return toBudget(
        await rpc("voice_budget_settle", {
          p_user_id: userId,
          p_reserved: Math.max(0, reservedSeconds),
          p_actual: Math.max(0, actualSeconds),
        }),
      );
    },
  };
}
