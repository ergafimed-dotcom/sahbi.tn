/** Supabase-backed idempotency store for the public Meta webhook. */

import { getSupabaseAdmin } from "@/lib/supabase/client";

import type { InboundStore } from "./webhook";

export function createSupabaseInboundStore(): InboundStore {
  return {
    async claim(eventId, input) {
      const { data, error } = await getSupabaseAdmin()
        .from("inbound_events")
        .insert({
          event_id: eventId,
          message_id: input.messageId,
          phone: input.phone,
          status: "processing",
        })
        .select("id")
        .maybeSingle();

      if (error) {
        // 23505 = unique violation: the message was already claimed.
        if (error.code === "23505") return false;
        throw new Error(error.message);
      }
      return Boolean(data);
    },

    async finish(eventId, status) {
      const { error } = await getSupabaseAdmin()
        .from("inbound_events")
        .update({ status, processed_at: new Date().toISOString() })
        .eq("event_id", eventId);
      if (error) throw new Error(error.message);
    },

    async countRecent(phone, sinceIso) {
      const { count, error } = await getSupabaseAdmin()
        .from("inbound_events")
        .select("*", { head: true, count: "exact" })
        .eq("phone", phone)
        .gte("created_at", sinceIso);
      if (error) throw new Error(error.message);
      return count ?? 0;
    },
  };
}
