import { describe, expect, it } from "vitest";

import {
  analyzeUnavailableMedia,
  isUnreadMediaQuestion,
  UNAVAILABLE_MEDIA_STORED,
} from "@/whatsapp/media-notice";

describe("analyzeUnavailableMedia", () => {
  it.each([
    "<document omis>",
    "<image omise>",
    "<message vocal omis>",
    "[Image omitted]",
    "(audio indisponible)",
    "pièce jointe omise",
    "document omis",
    "صورة محذوفة",
    "ملف غير متاح",
    "رسالة صوتية محذوفة",
  ])("detects the marker %s", (marker) => {
    const result = analyzeUnavailableMedia(marker);
    expect(result.hadPlaceholder).toBe(true);
    expect(result.onlyPlaceholder).toBe(true);
    expect(result.text).toBe("");
  });

  it("keeps real text and strips the marker", () => {
    const result = analyzeUnavailableMedia("bonjour <image omise>");
    expect(result.hadPlaceholder).toBe(true);
    expect(result.onlyPlaceholder).toBe(false);
    expect(result.text).toBe("bonjour");
  });

  it("leaves a normal message untouched", () => {
    const result = analyzeUnavailableMedia("شنوة الطقس اليوم؟");
    expect(result).toEqual({
      hadPlaceholder: false,
      onlyPlaceholder: false,
      text: "شنوة الطقس اليوم؟",
    });
  });

  it("provides a neutral sentinel for history", () => {
    expect(UNAVAILABLE_MEDIA_STORED).toContain("وسيط");
  });
});

describe("isUnreadMediaQuestion", () => {
  it.each(["ما قبلتش", "ما وصلنيش", "نسيت؟", "علاش ما جاوبتش", "tu n'as pas répondu"])(
    "recognises %s",
    (text) => {
      expect(isUnreadMediaQuestion(text)).toBe(true);
    },
  );

  it("ignores ordinary small talk", () => {
    expect(isUnreadMediaQuestion("صباح الخير")).toBe(false);
  });
});
