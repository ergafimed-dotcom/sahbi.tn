/**
 * Telegram <-> Sahbi account links (migration 0044).
 *
 * The store is an interface so the bot handlers stay testable without
 * Supabase. The Supabase implementation resolves the phone number to a
 * `users` row through the same account service the WhatsApp webhook uses.
 */

import { createSupabaseMemoryService } from "@/memory";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export interface TelegramLink {
  chatId: string;
  userId: string | null;
  phone: string | null;
  username?: string | null;
}

export interface TelegramLinkInput {
  chatId: string;
  telegramUserId?: string;
  username?: string;
  phone: string;
}

export interface TelegramLinkResult {
  phone: string;
  userId: string | null;
}

export interface TelegramLinkStore {
  findByChat(chatId: string): Promise<TelegramLink | null>;
  /** Links the chat to the Sahbi account behind `phone` (creating it if new). */
  link(input: TelegramLinkInput): Promise<TelegramLinkResult>;
  unlink(chatId: string): Promise<void>;
  /** Active chat linked to a phone number, for free reminders. */
  findChatByPhone(phone: string): Promise<string | null>;
  /** Active chat linked to a Sahbi user id. */
  findChatByUserId(userId: string): Promise<string | null>;
}

interface LinkRow {
  chat_id: string;
  user_id: string | null;
  phone: string | null;
  username?: string | null;
  disabled_at?: string | null;
}

export function createSupabaseTelegramLinkStore(): TelegramLinkStore {
  const admin = () => getSupabaseAdmin();

  return {
    async findByChat(chatId) {
      const { data, error } = await admin()
        .from("telegram_links")
        .select("chat_id,user_id,phone,username,disabled_at")
        .eq("chat_id", chatId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      const row = data as LinkRow | null;
      if (!row || row.disabled_at || !row.user_id) return null;
      return {
        chatId: row.chat_id,
        userId: row.user_id,
        phone: row.phone,
        username: row.username ?? null,
      };
    },

    async link(input) {
      // Same account service as WhatsApp: one Sahbi user per phone.
      const memory = createSupabaseMemoryService();
      const user = await memory.accounts.getOrCreateByPhone(input.phone);
      const now = new Date().toISOString();
      const { error } = await admin()
        .from("telegram_links")
        .upsert(
          {
            chat_id: input.chatId,
            telegram_user_id: input.telegramUserId ?? null,
            username: input.username ?? null,
            phone: input.phone,
            user_id: user.id,
            linked_at: now,
            disabled_at: null,
            updated_at: now,
          },
          { onConflict: "chat_id" },
        );
      if (error) throw new Error(error.message);
      return { phone: input.phone, userId: user.id };
    },

    async unlink(chatId) {
      const { error } = await admin()
        .from("telegram_links")
        .update({
          disabled_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("chat_id", chatId);
      if (error) throw new Error(error.message);
    },

    async findChatByPhone(phone) {
      const { data, error } = await admin()
        .from("telegram_links")
        .select("chat_id")
        .eq("phone", phone)
        .is("disabled_at", null)
        .not("user_id", "is", null)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as { chat_id?: string } | null)?.chat_id ?? null;
    },

    async findChatByUserId(userId) {
      const { data, error } = await admin()
        .from("telegram_links")
        .select("chat_id")
        .eq("user_id", userId)
        .is("disabled_at", null)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as { chat_id?: string } | null)?.chat_id ?? null;
    },
  };
}
