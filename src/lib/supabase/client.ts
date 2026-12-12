/**
 * Service-role Supabase client. It bypasses RLS, so it is server-only and must
 * never be imported from client components.
 *
 * Created lazily on first use so a missing env var never breaks `next build`.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { SERVER_ENV } from "@/lib/contracts/env";
import { getServerEnv } from "@/lib/env/server";

let cached: SupabaseClient | null = null;

/** Returns the singleton service-role client. */
export function getSupabaseAdmin(): SupabaseClient {
  if (cached) return cached;

  const env = getServerEnv();
  cached = createClient(env[SERVER_ENV.supabaseUrl], env[SERVER_ENV.supabaseServiceRoleKey], {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
  return cached;
}
