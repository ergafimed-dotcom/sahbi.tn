import { describe, expect, it } from "vitest";

import {
  buildTelegramDeepLink,
  generateTelegramLinkCode,
  isTelegramLinkCode,
  normalizeTelegramLinkCode,
  parseTelegramLinkCommand,
  parseTelegramLinkRequest,
  telegramLinkInstructionsText,
} from "@/telegram/link-codes";

describe("Telegram link codes", () => {
  it("generates an unambiguous 8-character code", () => {
    const code = generateTelegramLinkCode(() => 0);
    expect(code).toBe("AAAAAAAA");
    expect(code).toHaveLength(8);
    expect(isTelegramLinkCode(code)).toBe(true);
  });

  it("normalises spacing, dashes and the link_ prefix", () => {
    expect(normalizeTelegramLinkCode(" link_abcd-2345 ")).toBe("ABCD2345");
    expect(isTelegramLinkCode("ABCD2345")).toBe(true);
    expect(isTelegramLinkCode("ABCD234O")).toBe(false);
    expect(isTelegramLinkCode("SHORT")).toBe(false);
  });

  it("extracts codes from /start and /link commands only", () => {
    expect(parseTelegramLinkCommand("/start link_ABCD2345")).toBe("ABCD2345");
    expect(parseTelegramLinkCommand("/start ABCD2345")).toBe("ABCD2345");
    expect(parseTelegramLinkCommand("/link abcd-2345")).toBe("ABCD2345");
    expect(parseTelegramLinkCommand("/start sahbi")).toBeNull();
    expect(parseTelegramLinkCommand("/link")).toBeNull();
    expect(parseTelegramLinkCommand("سلام")).toBeNull();
  });

  it("recognises explicit link intents in Tunisian Arabic and /link", () => {
    for (const text of [
      "/link",
      "/telegram",
      "اربط تيليغرام",
      "ربط تليغرام",
      "ربط الحساب مع Telegram",
      "كود تيليغرام",
      "اربطني مع تليغرام",
      "telegram link",
    ]) {
      expect(parseTelegramLinkRequest(text)).toBe(true);
    }
    for (const text of [
      "شنوّة أخبار Telegram؟",
      "كيفاش نستعمل تيليغرام",
      "ذكرني غدوة",
    ]) {
      expect(parseTelegramLinkRequest(text)).toBe(false);
    }
  });

  it("builds a t.me deep link and a WhatsApp instruction message", () => {
    expect(buildTelegramDeepLink("@sahbi_tn_bot", "abcd2345")).toBe(
      "https://t.me/sahbi_tn_bot?start=link_ABCD2345",
    );
    expect(buildTelegramDeepLink("bad name", "ABCD2345")).toBeNull();
    expect(buildTelegramDeepLink("sahbi_tn_bot", "nope")).toBeNull();

    const text = telegramLinkInstructionsText({
      code: "ABCD2345",
      deepLink: "https://t.me/sahbi_tn_bot?start=link_ABCD2345",
      botUsername: "sahbi_tn_bot",
    });
    expect(text).toContain("https://t.me/sahbi_tn_bot?start=link_ABCD2345");
    expect(text).toContain("/start link_ABCD2345");
    expect(text).toContain("15");
    expect(text).not.toMatch(/\+216/);
  });
});
