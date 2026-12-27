import { describe, expect, it } from "vitest";

import {
  handleTelegramEvent,
  TELEGRAM_ACCOUNT_LINKED_TEXT,
  TELEGRAM_ASK_AGAIN_TEXT,
  TELEGRAM_BOT_ERROR_TEXT,
  TELEGRAM_FOREIGN_CONTACT_TEXT,
  TELEGRAM_HELP_TEXT,
  TELEGRAM_LINKED_START_TEXT,
  TELEGRAM_LINK_CODE_EXPIRED_TEXT,
  TELEGRAM_LINK_CODE_INVALID_TEXT,
  TELEGRAM_LINK_CODE_USED_TEXT,
  TELEGRAM_START_TEXT,
  TELEGRAM_UNLINKED_TEXT,
  telegramLinkedText,
} from "@/telegram/bot";
import {
  parseTelegramUpdate,
  sendTelegramText,
  verifyTelegramSecret,
  type TelegramEvent,
} from "@/telegram/client";
import type { TelegramLink, TelegramLinkStore } from "@/telegram/links";

function createLinkStore(initial: TelegramLink | null = null) {
  let link: TelegramLink | null = initial;
  const unlinked: string[] = [];
  const linkedByCode: Array<{ chatId: string; userId: string }> = [];
  const store: TelegramLinkStore = {
    async findByChat(chatId) {
      return link && link.chatId === chatId ? link : null;
    },
    async link(input) {
      link = {
        chatId: input.chatId,
        userId: "u1",
        phone: input.phone,
        username: input.username ?? null,
      };
      return { phone: input.phone, userId: "u1" };
    },
    async linkToUser(input) {
      linkedByCode.push({ chatId: input.chatId, userId: input.userId });
      link = {
        chatId: input.chatId,
        userId: input.userId,
        // Code-linked rows store no phone; the server resolves it from users.
        phone: "+21628287799",
        username: input.username ?? null,
      };
      return { userId: input.userId };
    },
    async unlink(chatId) {
      unlinked.push(chatId);
      link = null;
    },
    async findChatByPhone(phone) {
      return link?.phone === phone ? link.chatId : null;
    },
    async findChatByUserId(userId) {
      return link?.userId === userId ? link.chatId : null;
    },
  };
  return { store, unlinked, linkedByCode };
}

function setup(
  initial: TelegramLink | null = null,
  options: {
    consume?: (code: string) => Promise<
      | { ok: true; userId: string }
      | { ok: false; reason: "invalid" | "expired" | "used" }
    >;
    listReminders?: (input: { userId: string; phone: string }) => Promise<string>;
  } = {},
) {
  const { store, unlinked, linkedByCode } = createLinkStore(initial);
  const sent: Array<{ chatId: string; text: string; replyMarkup?: unknown }> = [];
  const brainCalls: Array<{ phone: string; text: string }> = [];
  return {
    sent,
    unlinked,
    linkedByCode,
    brainCalls,
    deps: {
      links: store,
      ...(options.consume ? { linkCodes: { consume: options.consume } } : {}),
      ...(options.listReminders ? { listReminders: options.listReminders } : {}),
      async send(input: { chatId: string; text: string; replyMarkup?: unknown }) {
        sent.push(input);
      },
      async brainReply(input: { phone: string; text: string }) {
        brainCalls.push({ phone: input.phone, text: input.text });
        return "جواب من Sahbi";
      },
    },
  };
}

const textEvent = (text: string, chatId = "900", userId = "42"): TelegramEvent => ({
  kind: "text",
  updateId: 1,
  chatId,
  userId,
  text,
});

describe("Telegram update parsing", () => {
  it("parses a text message", () => {
    expect(
      parseTelegramUpdate({
        update_id: 10,
        message: {
          chat: { id: 900 },
          from: { id: 42, username: "sami" },
          text: " /start ",
        },
      }),
    ).toEqual({
      updateId: 10,
      chatId: "900",
      userId: "42",
      username: "sami",
      kind: "text",
      text: "/start",
    });
  });

  it("parses a shared contact", () => {
    expect(
      parseTelegramUpdate({
        update_id: 11,
        message: {
          chat: { id: 900 },
          from: { id: 42 },
          contact: { phone_number: "+216 28 287 799", user_id: 42 },
        },
      }),
    ).toEqual({
      updateId: 11,
      chatId: "900",
      userId: "42",
      kind: "contact",
      phone: "+216 28 287 799",
      contactUserId: "42",
    });
  });

  it("ignores callbacks and malformed payloads", () => {
    expect(parseTelegramUpdate(null)).toBeNull();
    expect(parseTelegramUpdate({ update_id: 1, callback_query: {} })).toBeNull();
    expect(parseTelegramUpdate({ message: { chat: { id: 1 } } })).toBeNull();
  });

  it("checks the webhook secret in constant time", () => {
    expect(verifyTelegramSecret("s3cret", "s3cret")).toBe(true);
    expect(verifyTelegramSecret("wrong", "s3cret")).toBe(false);
    expect(verifyTelegramSecret(null, "s3cret")).toBe(false);
    expect(verifyTelegramSecret("x", "")).toBe(false);
  });
});

describe("Telegram send", () => {
  it("sends text and keeps the reply keyboard on the last chunk", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      calls.push({
        url: String(url),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ ok: true, result: { message_id: calls.length } }), {
        status: 200,
      });
    };
    const longText = "ا".repeat(4000);
    const result = await sendTelegramText(
      { chatId: "900", text: longText, replyMarkup: { remove_keyboard: true } },
      { token: "T", fetchImpl },
    );

    expect(result.messageIds).toEqual(["1", "2"]);
    expect(calls[0]?.url).toBe("https://api.telegram.org/botT/sendMessage");
    expect(calls[0]?.body.chat_id).toBe("900");
    expect(calls[0]?.body.reply_markup).toBeUndefined();
    expect(calls[1]?.body.reply_markup).toEqual({ remove_keyboard: true });
    expect(
      `${String(calls[0]?.body.text)}${String(calls[1]?.body.text)}`,
    ).toBe(longText);
  });
});

describe("Telegram bot conversation", () => {
  it("asks an unlinked chat to share its phone with the verified button", async () => {
    const { deps, sent } = setup();
    await handleTelegramEvent(textEvent("/start"), deps);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toBe(TELEGRAM_START_TEXT);
    expect(sent[0]?.replyMarkup).toMatchObject({
      keyboard: [[{ text: expect.any(String), request_contact: true }]],
    });
  });

  it("links the Sahbi account after the contact share and confirms", async () => {
    const { deps, sent } = setup();
    await handleTelegramEvent(
      {
        kind: "contact",
        updateId: 2,
        chatId: "900",
        userId: "42",
        phone: "28 287 799",
        contactUserId: "42",
      },
      deps,
    );
    expect(sent[0]?.text).toBe(telegramLinkedText("+21628287799"));
  });

  it("rejects a contact that belongs to someone else", async () => {
    const { deps, sent } = setup();
    await handleTelegramEvent(
      {
        kind: "contact",
        updateId: 3,
        chatId: "900",
        userId: "42",
        phone: "+21628287799",
        contactUserId: "99",
      },
      deps,
    );
    expect(sent[0]?.text).toBe(TELEGRAM_FOREIGN_CONTACT_TEXT);
  });

  it("answers linked chats through the brain and sends the reply", async () => {
    const { deps, sent, brainCalls } = setup({
      chatId: "900",
      userId: "u1",
      phone: "+21628287799",
    });
    await handleTelegramEvent(textEvent("شنوة الطقس؟"), deps);
    expect(brainCalls).toEqual([{ phone: "+21628287799", text: "شنوة الطقس؟" }]);
    expect(sent).toEqual([{ chatId: "900", text: "جواب من Sahbi" }]);
  });

  it("asks again without the brain when an unlinked chat just writes text", async () => {
    const { deps, sent, brainCalls } = setup();
    await handleTelegramEvent(textEvent("سلام"), deps);
    expect(brainCalls).toHaveLength(0);
    expect(sent[0]?.text).toBe(TELEGRAM_ASK_AGAIN_TEXT);
  });

  it("unlinks on /stop", async () => {
    const { deps, sent, unlinked } = setup({
      chatId: "900",
      userId: "u1",
      phone: "+21628287799",
    });
    await handleTelegramEvent(textEvent("/stop"), deps);
    expect(unlinked).toEqual(["900"]);
    expect(sent[0]?.text).toBe(TELEGRAM_UNLINKED_TEXT);
  });

  it("links the existing account through a one-time code without sharing the phone", async () => {
    let consumed = "";
    const { deps, sent, linkedByCode, brainCalls } = setup(null, {
      consume: async (code) => {
        consumed = code;
        return { ok: true, userId: "u-existing" };
      },
    });
    await handleTelegramEvent(textEvent("/start link_ABCD2345"), deps);
    expect(consumed).toBe("ABCD2345");
    expect(linkedByCode).toEqual([{ chatId: "900", userId: "u-existing" }]);
    expect(sent[0]?.text).toBe(TELEGRAM_ACCOUNT_LINKED_TEXT);
    expect(sent[0]?.text).not.toContain("+216");

    // The following message goes to the brain with the server-resolved phone.
    await handleTelegramEvent(textEvent("ذكرني بعد 5 دقائق"), deps);
    expect(brainCalls).toEqual([
      { phone: "+21628287799", text: "ذكرني بعد 5 دقائق" },
    ]);
  });

  it("explains expired, used or invalid link codes", async () => {
    const cases = [
      ["expired", TELEGRAM_LINK_CODE_EXPIRED_TEXT],
      ["used", TELEGRAM_LINK_CODE_USED_TEXT],
      ["invalid", TELEGRAM_LINK_CODE_INVALID_TEXT],
    ] as const;
    for (const [reason, text] of cases) {
      const { deps, sent } = setup(null, {
        consume: async () => ({ ok: false, reason }),
      });
      await handleTelegramEvent(textEvent("/link ABCD2345"), deps);
      expect(sent[0]?.text).toBe(text);
    }
  });

  it("rejects malformed link payloads instead of sending them to the brain", async () => {
    const { deps, sent, brainCalls } = setup();
    await handleTelegramEvent(textEvent("/start link_BAD"), deps);
    expect(brainCalls).toHaveLength(0);
    expect(sent[0]?.text).toBe(TELEGRAM_LINK_CODE_INVALID_TEXT);
  });

  it("keeps the landing deep link /start sahbi as a normal start", async () => {
    const { deps, sent } = setup();
    await handleTelegramEvent(textEvent("/start sahbi"), deps);
    expect(sent[0]?.text).toBe(TELEGRAM_START_TEXT);
  });

  it("answers /help with the command guide and /start with the welcome back", async () => {
    const { deps, sent, brainCalls } = setup({
      chatId: "900",
      userId: "u1",
      phone: "+21628287799",
    });
    await handleTelegramEvent(textEvent("/help"), deps);
    expect(sent[0]?.text).toBe(TELEGRAM_HELP_TEXT);
    await handleTelegramEvent(textEvent("/start"), deps);
    expect(sent[1]?.text).toBe(TELEGRAM_LINKED_START_TEXT);
    expect(TELEGRAM_LINKED_START_TEXT).not.toContain("مزيان");
    expect(brainCalls).toHaveLength(0);
  });

  it("lists reminders and routines deterministically on /reminders and /tasks", async () => {
    const calls: Array<{ userId: string; phone: string }> = [];
    const { deps, sent, brainCalls } = setup(
      { chatId: "900", userId: "u1", phone: "+21628287799" },
      {
        listReminders: async (input) => {
          calls.push(input);
          return "⏰ تذكيراتك الجاية:\n• 27/12 الساعة 14:30 — فاتورة الماء";
        },
      },
    );
    await handleTelegramEvent(textEvent("/reminders@SahbiTnBot"), deps);
    await handleTelegramEvent(textEvent("/tasks"), deps);
    expect(calls).toEqual([
      { userId: "u1", phone: "+21628287799" },
      { userId: "u1", phone: "+21628287799" },
    ]);
    expect(sent[0]?.text).toContain("فاتورة الماء");
    expect(sent[1]?.text).toContain("فاتورة الماء");
    expect(brainCalls).toHaveLength(0);
  });

  it("keeps /reminders away from the brain and reports failures honestly", async () => {
    const { deps, sent, brainCalls } = setup(
      { chatId: "900", userId: "u1", phone: "+21628287799" },
      {
        listReminders: async () => {
          throw new Error("db down");
        },
      },
    );
    await handleTelegramEvent(textEvent("/reminders"), deps);
    expect(brainCalls).toHaveLength(0);
    expect(sent[0]?.text).toBe(TELEGRAM_BOT_ERROR_TEXT);
  });

  it("asks an unlinked chat to link before /reminders", async () => {
    const { deps, sent, brainCalls } = setup();
    await handleTelegramEvent(textEvent("/reminders"), deps);
    expect(sent[0]?.text).toBe(TELEGRAM_ASK_AGAIN_TEXT);
    expect(brainCalls).toHaveLength(0);
  });
});
