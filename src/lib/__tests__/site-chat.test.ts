import { describe, expect, it } from "vitest";

import {
  SITE_CHAT_HISTORY_MAX,
  activationCode,
  chatCodePreamble,
  emailStartSchema,
  emailVerifySchema,
  extractReferralCode,
  extractSiteCode,
  formatReferralCode,
  formatUnifiedCode,
  parseInvitationInput,
  referralCode,
  reentryState,
  siteChatSchema,
} from "@/lib/site-chat";

describe("site chat contract", () => {
  it("accepts a plain message and trims it", () => {
    const parsed = siteChatSchema.parse({ message: "  Ahla Sahbi  " });
    expect(parsed.message).toBe("Ahla Sahbi");
  });

  it("accepts an optional code, visitor id and short history", () => {
    const parsed = siteChatSchema.parse({
      message: "chniya",
      code: "SAHBI-D6CBC9",
      visitorId: "6f1c1c2e-5c4b-4a3f-9c9e-0f1a2b3c4d5e",
      history: [
        { role: "user", text: "ahla" },
        { role: "model", text: "ahla bik" },
      ],
    });
    expect(parsed.code).toBe("SAHBI-D6CBC9");
    expect(parsed.visitorId).toBe("6f1c1c2e-5c4b-4a3f-9c9e-0f1a2b3c4d5e");
    expect(parsed.history).toHaveLength(2);
  });

  it("rejects empty and oversized messages", () => {
    expect(siteChatSchema.safeParse({ message: "   " }).success).toBe(false);
    expect(siteChatSchema.safeParse({ message: "x".repeat(2001) }).success).toBe(false);
  });

  it("rejects a visitor id with unsafe characters", () => {
    expect(siteChatSchema.safeParse({ message: "salut", visitorId: "abc def ghi" }).success).toBe(
      false,
    );
    expect(siteChatSchema.safeParse({ message: "salut", visitorId: "short" }).success).toBe(false);
  });

  it("caps the history length", () => {
    const history = Array.from({ length: SITE_CHAT_HISTORY_MAX + 1 }, () => ({
      role: "user" as const,
      text: "salut",
    }));
    expect(siteChatSchema.safeParse({ message: "salut", history }).success).toBe(false);
  });

  it("carries the verified session code", () => {
    const parsed = siteChatSchema.parse({
      message: "ahla",
      sessionCode: "CONNECT:0123456789abcdef0123456789abcdef",
    });
    expect(parsed.sessionCode).toContain("CONNECT:");
    expect(siteChatSchema.safeParse({ message: "ahla", sessionCode: "x" }).success).toBe(false);
  });
});

describe("email activation contract", () => {
  it("accepts a start payload", () => {
    expect(emailStartSchema.safeParse({ email: "karim@example.com", lang: "ar" }).success).toBe(
      true,
    );
    // Format is validated by the route (isValidEmail); the schema is a size guard.
    expect(emailStartSchema.safeParse({ email: "nope@x" }).success).toBe(true);
    expect(emailStartSchema.safeParse({ email: "" }).success).toBe(false);
  });

  it("requires exactly 6 digits to verify", () => {
    expect(
      emailVerifySchema.safeParse({ email: "karim@example.com", code: "123456" }).success,
    ).toBe(true);
    expect(
      emailVerifySchema.safeParse({ email: "karim@example.com", code: "12345" }).success,
    ).toBe(false);
    expect(
      emailVerifySchema.safeParse({ email: "karim@example.com", code: "12345a" }).success,
    ).toBe(false);
  });

  it("carries the visitor and ignores invitation fields", () => {
    const parsed = emailVerifySchema.parse({
      email: "karim@example.com",
      code: "000123",
      visitorId: "visitor-abc-123",
      referral: "WA.ME-REF-ABCD1234",
    });
    expect(parsed.visitorId).toBe("visitor-abc-123");
    // Email verification is separate from the invitation logic: the field is
    // stripped, never forwarded.
    expect("referral" in parsed).toBe(false);
  });
});

describe("invitation code extraction", () => {
  it("extracts the WhatsApp activation code from any sentence", () => {
    expect(extractSiteCode("SAHBI-d6cbc9")).toBe("SAHBI-D6CBC9");
    expect(
      extractSiteCode("Salut ! Je t'invite sur Sahbi. Mon code : SAHBI-E4DAF7"),
    ).toBe("SAHBI-E4DAF7");
    expect(extractSiteCode("sahbi k89hep")).toBe("SAHBI-K89HEP");
    expect(extractSiteCode("SAHBI-12345")).toBeNull();
    expect(extractSiteCode(null)).toBeNull();
  });
});

describe("unified code format", () => {
  it("always renders SAHBI-XXXXXX in uppercase with one prefix", () => {
    expect(formatUnifiedCode("k89hep")).toBe("SAHBI-K89HEP");
    expect(formatUnifiedCode("SAHBI-5fd050")).toBe("SAHBI-5FD050");
    expect(formatUnifiedCode("SAHBI-SA")).toBeNull();
    expect(formatUnifiedCode("SAHBI-SA HBI-5fd050")).toBe("SAHBI-5FD050");
    expect(formatUnifiedCode("SAHBI")).toBeNull();
    expect(formatUnifiedCode("CONNECT:4f8d13aaaaaaaaaaaaaaaaaaaa")).toBeNull();
    expect(formatUnifiedCode("WA.ME-REF-ABCD1234")).toBeNull();
  });

  it("never doubles the prefix when normalising twice", () => {
    const once = formatUnifiedCode("5fd050");
    expect(formatUnifiedCode(once)).toBe("SAHBI-5FD050");
  });

  it("keeps the father code separate from the conversion ref", () => {
    expect(activationCode({ referralCode: "SAHBI-K89HEP" })).toBe("SAHBI-K89HEP");
    expect(activationCode({ referralCode: null })).toBeNull();
    expect(referralCode({ shortCode: "ABCD12" })).toBe("WA.ME-REF-ABCD12");
    expect(referralCode({ shortCode: "SAHBI-5FD050" })).toBeNull();
  });
});

describe("invitation code format", () => {
  it("renders the WA.ME-REF conversion ref in uppercase with one prefix", () => {
    expect(formatReferralCode("abcd12")).toBe("WA.ME-REF-ABCD12");
    expect(formatReferralCode("abcd1234")).toBe("WA.ME-REF-ABCD1234");
    expect(formatReferralCode("wa.me-ref-abcd1234")).toBe("WA.ME-REF-ABCD1234");
    expect(formatReferralCode("WA.ME-REF-WA.ME-REF-ABCD1234")).toBe("WA.ME-REF-ABCD1234");
    expect(formatReferralCode("WA.ME-REF-ABC")).toBeNull();
    expect(formatReferralCode("SAHBI-K89HEP")).toBeNull();
    expect(formatReferralCode(null)).toBeNull();
  });

  it("extracts an invitation code from a shared sentence", () => {
    expect(
      extractReferralCode("Salut ! Mon code d'invitation : WA.ME-REF-ABCD1234"),
    ).toBe("WA.ME-REF-ABCD1234");
    expect(extractReferralCode("code: wa.me.ref.abcd1234")).toBe("WA.ME-REF-ABCD1234");
    expect(extractReferralCode("SAHBI-K89HEP")).toBeNull();
  });
});

describe("chat code preamble", () => {
  it("explains the activation code and asks for a warm welcome", () => {
    const text = chatCodePreamble("K89HEP");
    expect(text).toContain("SAHBI-K89HEP");
    expect(text).toContain("موش سؤال");
    expect(text).toContain("رحّب");
  });
});

describe("invitation field parsing", () => {
  it("accepts and normalizes SAHBI codes", () => {
    expect(parseInvitationInput("SAHBI-d6cbc9")).toEqual({ kind: "code", code: "SAHBI-D6CBC9" });
    expect(parseInvitationInput("d6cbc9")).toEqual({ kind: "code", code: "SAHBI-D6CBC9" });
    expect(parseInvitationInput("Mon code: sahbi 5fd050")).toEqual({
      kind: "code",
      code: "SAHBI-5FD050",
    });
  });

  it("accepts the conversion ref family", () => {
    expect(parseInvitationInput("WA.ME-REF-ABCD12")).toEqual({
      kind: "code",
      code: "WA.ME-REF-ABCD12",
    });
  });

  it("names a phone number instead of a vague invalid", () => {
    expect(parseInvitationInput("+216 50 123 456")).toEqual({ kind: "phone" });
    expect(parseInvitationInput("28287799")).toEqual({ kind: "phone" });
    expect(parseInvitationInput("0021650123456")).toEqual({ kind: "phone" });
  });

  it("rejects empty and malformed input", () => {
    expect(parseInvitationInput("")).toEqual({ kind: "invalid" });
    expect(parseInvitationInput("hello")).toEqual({ kind: "invalid" });
    expect(parseInvitationInput("SAHBI-12")).toEqual({ kind: "invalid" });
  });
});

describe("reentryState", () => {
  it("treats an unknown email or number as new", () => {
    expect(reentryState(null)).toEqual({
      existing: false,
      credits: null,
      plan: null,
      exhausted: false,
    });
    expect(reentryState(undefined).existing).toBe(false);
  });

  it("restores an existing account with credits", () => {
    expect(reentryState({ credits: 120, plan: "free" })).toEqual({
      existing: true,
      credits: 120,
      plan: "free",
      exhausted: false,
    });
  });

  it("flags an exhausted balance on re-entry instead of treating it as new", () => {
    expect(reentryState({ credits: 0, plan: "free" })).toMatchObject({
      existing: true,
      credits: 0,
      exhausted: true,
    });
    // A missing balance is never read as "has credits".
    expect(reentryState({ plan: "pro" })).toMatchObject({ credits: 0, exhausted: true });
  });
});
