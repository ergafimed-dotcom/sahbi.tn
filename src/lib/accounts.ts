/**
 * Picks the account store: real Supabase when the project is configured with
 * non-placeholder credentials AND the 0003 RPCs exist, otherwise the in-memory
 * demo store so the site keeps working before the migration is applied.
 */

import type { AccountStore } from "@/lib/contracts/account";
import { SERVER_ENV } from "@/lib/contracts/env";
import { getServerEnv } from "@/lib/env/server";
import { createSupabaseAccountStore } from "@/lib/supabase/accounts";
import { getAccountStore as getDemoAccountStore } from "@/mock/accounts";

let cached: AccountStore | null = null;

function hasRealSupabase(): boolean {
  try {
    const env = getServerEnv();
    const url = env[SERVER_ENV.supabaseUrl] ?? "";
    const key = env[SERVER_ENV.supabaseServiceRoleKey] ?? "";
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)) return false;
    if (/mock|example|localhost/.test(url)) return false;
    return key.length > 40;
  } catch {
    return false;
  }
}

export async function getAccountStore(): Promise<AccountStore> {
  if (cached) return cached;

  if (!hasRealSupabase()) {
    cached = getDemoAccountStore();
    return cached;
  }

  const candidate = createSupabaseAccountStore();
  try {
    // Harmless probe: returns null when the function exists, throws when the
    // 0003 migration has not been applied to this project yet.
    await candidate.get("CONNECT:probe0000");
    cached = candidate;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/could not find the function|does not exist/i.test(message)) {
      console.warn(
        "Supabase account RPCs missing (apply supabase/migrations/0003_accounts_credits.sql). Using the demo store.",
      );
      cached = getDemoAccountStore();
    } else {
      throw error;
    }
  }
  return cached;
}
