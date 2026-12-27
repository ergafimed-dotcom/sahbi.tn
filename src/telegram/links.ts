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

export interface TelegramLinkUserInput {
  chatId: string;
  userId: string;
  telegramUserId?: string;
  username?: string;
}

export interface TelegramLinkResult {
  phone: string;
  userId: string | null;
}

export interface TelegramLinkStore {
  findByChat(chatId: string): Promise<TelegramLink | null>;
  /** Links the chat to the Sahbi account behind `phone` (creating it if new). */
  link(input: TelegramLinkInput): Promise<TelegramLinkResult>;
  /** Links the chat to an existing Sahbi user id without storing the phone. */
  linkToUser(input: TelegramLinkUserInput): Promise<{ userId: string }>;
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

  async function userPhoneById(userId: string): Promise<string | null> {
    const { data, error } = await admin()
      .from("users")
      .select("phone")
      .eq("id", userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as { phone?: string | null } | null)?.phone ?? null;
  }

  async function findChatByUserId(userId: string): Promise<string | null> {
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
  }

  async function disableOtherChats(userId: string, keepChatId: string): Promise<void> {
    const now = new Date().toISOString();
    // One active chat per Sahbi account: relinking from a new Telegram account
    // retires the old chat and clears its stored identifiers.
    const { error } = await admin()
      .from("telegram_links")
      .update({
        disabled_at: now,
        updated_at: now,
        phone: null,
        user_id: null,
        telegram_user_id: null,
        username: null,
      })
      .eq("user_id", userId)
      .neq("chat_id", keepChatId)
      .is("disabled_at", null);
    if (error) throw new Error(error.message);
  }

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
      // Code-linked rows store no phone: resolve it from the Sahbi user row
      // server-side so the brain keeps the same account identity.
      let phone = row.phone;
      if (!phone) {
        phone = await userPhoneById(row.user_id).catch(() => null);
      }
      return {
        chatId: row.chat_id,
        userId: row.user_id,
        phone,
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
      await disableOtherChats(user.id, input.chatId).catch(() => {});
      return { phone: input.phone, userId: user.id };
    },

    async linkToUser(input) {
      const now = new Date().toISOString();
      const { error } = await admin()
        .from("telegram_links")
        .upsert(
          {
            chat_id: input.chatId,
            telegram_user_id: input.telegramUserId ?? null,
            username: input.username ?? null,
            // Privacy: a code link resolves the user id; the phone stays in
            // `users` only and is never copied into Telegram link rows.
            phone: null,
            user_id: input.userId,
            linked_at: now,
            disabled_at: null,
            updated_at: now,
          },
          { onConflict: "chat_id" },
        );
      if (error) throw new Error(error.message);
      await disableOtherChats(input.userId, input.chatId).catch(() => {});
      return { userId: input.userId };
    },

    async unlink(chatId) {
      const now = new Date().toISOString();
      // Clean identifiers on /stop; the row stays as a disabled tombstone.
      const { error } = await admin()
        .from("telegram_links")
        .update({
          disabled_at: now,
          updated_at: now,
          phone: null,
          user_id: null,
          telegram_user_id: null,
          username: null,
        })
        .eq("chat_id", chatId);
      if (error) throw new Error(error.message);
    },

    async findChatByPhone(phone) {
      // Code-linked rows have no phone column: resolve the user first.
      try {
        const { data: userRow } = await admin()
          .from("users")
          .select("id")
          .eq("phone", phone)
          .maybeSingle();
        const userId = (userRow as { id?: string } | null)?.id;
        if (userId) {
          const chatId = await findChatByUserId(userId);
          if (chatId) return chatId;
        }
      } catch {
        // Fall back to the legacy phone column below.
      }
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

    findChatByUserId,
  };
}
