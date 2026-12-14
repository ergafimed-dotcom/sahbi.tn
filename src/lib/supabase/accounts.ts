/**
 * Supabase-backed account store. Every operation is a single RPC defined in
 * supabase/migrations/0003_accounts_credits.sql, so the balance stays atomic
 * and the service-role key never leaves the server.
 */

import { randomUUID } from "node:crypto";

import {
  creditsForTokens,
  normalizeSessionCode,
  sessionCodeBody,
  type AccountStore,
  type AccountSummary,
} from "@/lib/contracts/account";

import { getSupabaseAdmin } from "./client";

export function createSupabaseAccountStore(): AccountStore {
  async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await getSupabaseAdmin().rpc(fn, args);
    if (error) throw new Error(error.message);
    return data as T;
  }

  async function summary(code: string): Promise<AccountSummary | null> {
    const normalized = normalizeSessionCode(code);
    if (sessionCodeBody(normalized).length < 4) return null;
    return rpc<AccountSummary | null>("account_summary", { p_code: normalized });
  }

  return {
    async openSession({ code, referral }) {
      const existing = await summary(code);
      const opened = await rpc<AccountSummary>("open_account_session", {
        p_code: code,
        p_referral: referral ?? null,
      });
      return { summary: opened, created: !existing };
    },

    get: summary,

    async resolveShortCode(ref) {
      const code = await rpc<string | null>("resolve_short_code", { p_ref: ref });
      return code ? { code } : null;
    },

    async claimShortCode(ref) {
      const claim = await rpc<{
        code: string;
        claimedAt: string;
        claimCount: number;
      } | null>("claim_short_code", { p_ref: ref });
      return claim;
    },

    async addAccount(code) {
      return rpc<AccountSummary>("add_account_code", { p_code: code });
    },

    async getReferral(code) {
      const referralCode = await rpc<string | null>("get_account_referral", { p_code: code });
      if (!referralCode) throw new Error("Compte introuvable.");
      return { referralCode };
    },

    async simulateFriendSignup(code) {
      const current = await summary(code);
      if (!current) throw new Error("Compte introuvable.");
      await rpc("open_account_session", {
        p_code: `CONNECT:${randomUUID().replace(/-/g, "")}`,
        p_referral: current.account.referralCode,
      });
      const updated = await summary(code);
      if (!updated) throw new Error("Compte introuvable.");
      return updated;
    },

    async recordUsage(code, tokens, label) {
      const safeTokens = Math.max(1, Math.round(tokens));
      const updated = await rpc<AccountSummary>("record_token_usage", {
        p_code: code,
        p_tokens: safeTokens,
        p_label: label,
      });
      return { summary: updated, cost: creditsForTokens(safeTokens) };
    },

    async charge(code, credits, label) {
      return rpc<AccountSummary>("charge_account", {
        p_code: code,
        p_credits: credits,
        p_label: label,
      });
    },

    async adjustCredits(code, change) {
      return rpc<AccountSummary>("admin_adjust_credits", {
        p_code: code,
        p_amount: change.absoluteCredits ?? change.amount ?? 0,
        p_reason: change.reason ?? null,
        p_absolute: change.absoluteCredits !== undefined,
      });
    },

    reset() {
      throw new Error("reset() n’est pas disponible avec Supabase.");
    },
  };
}
