/** Supabase lookup: has this WhatsApp number been linked to an account? */

import { getSupabaseAdmin } from "@/lib/supabase/client";

import type { IdentityLookup } from "./webhook";

export function createSupabaseIdentityLookup(): IdentityLookup {
  return {
    async isLinked(phone) {
      const { data, error } = await getSupabaseAdmin()
        .from("account_identities")
        .select("phone")
        .eq("phone", phone)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return Boolean(data);
    },
  };
}
