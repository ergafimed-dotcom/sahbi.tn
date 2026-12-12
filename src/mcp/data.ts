/** Supabase-backed helpers shared by the Sahbi MCP tools. */

import type { AccountSummary } from "@/lib/contracts/account";
import { normalizeSessionCode } from "@/lib/contracts/account";
import { getAccountStore } from "@/lib/accounts";
import { normalizePhone } from "@/lib/phone";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export interface ResolvedAccount {
  accountId: string;
  code: string;
  shortCode: string | null;
  summary: AccountSummary;
}

interface IdentityRow {
  account_id: string;
  primary_code: string;
}

/** Resolves an account from an explicit CONNECT code or from a linked phone. */
export async function resolveAccount(input: {
  phone?: unknown;
  code?: unknown;
}): Promise<ResolvedAccount> {
  const store = await getAccountStore();
  const rawCode = typeof input.code === "string" ? input.code.trim() : "";

  if (rawCode.length > 0) {
    const summary = await store.get(rawCode);
    if (!summary) throw new Error("Code de session inconnu.");
    const primary = summary.account.codes[0] ?? normalizeSessionCode(rawCode);
    return {
      accountId: summary.account.id,
      code: primary,
      shortCode: summary.account.refs[primary] ?? null,
      summary,
    };
  }

  const parsed = normalizePhone(typeof input.phone === "string" ? input.phone : "");
  if (!parsed.ok) throw new Error("Numéro de téléphone invalide.");

  const { data, error } = await getSupabaseAdmin()
    .from("account_identities")
    .select("account_id, primary_code")
    .eq("phone", parsed.e164)
    .maybeSingle();

  if (error) {
    throw new Error(
      `account_identities indisponible: ${error.message} (appliquer 0006_openbot_bridge.sql)`,
    );
  }
  if (!data) {
    throw new Error("Ce numéro n'est lié à aucun compte. Envoyez d'abord un code CONNECT.");
  }

  const row = data as IdentityRow;
  const summary = await store.get(row.primary_code);
  if (!summary) throw new Error("Compte introuvable pour ce code de session.");

  return {
    accountId: row.account_id,
    code: row.primary_code,
    shortCode: summary.account.refs[row.primary_code] ?? null,
    summary,
  };
}

/** Normalizes a phone argument or throws a readable error. */
export function requirePhone(value: unknown): string {
  const parsed = normalizePhone(typeof value === "string" ? value : "");
  if (!parsed.ok) throw new Error("Numéro de téléphone invalide.");
  return parsed.e164;
}

export function optionalText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
