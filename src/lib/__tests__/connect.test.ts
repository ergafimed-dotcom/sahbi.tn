import { describe, expect, it } from "vitest";

import {
  DESKTOP_BREAKPOINT_PX,
  buildConnectLink,
  buildSessionMessage,
  buildWhatsAppWebLink,
  chooseConnectFlow,
} from "@/lib/connect";
import { OPENING_MESSAGE, TEST_WHATSAPP_NUMBER } from "@/lib/contracts/brand";

describe("WhatsApp connect links", () => {
  it("encodes the eSIM test number and the exact opening message", () => {
    expect(TEST_WHATSAPP_NUMBER).toBe("+21628287799");
    expect(OPENING_MESSAGE).toBe(
      "Ahla ya Sahbi! N7eb esta3mel el assistant. Efrah bya aad xD",
    );

    const link = buildConnectLink(TEST_WHATSAPP_NUMBER);

    expect(link.startsWith("https://wa.me/21628287799?text=")).toBe(true);
    expect(new URL(link).searchParams.get("text")).toBe(OPENING_MESSAGE);
  });

  it("honours a custom number and message", () => {
    expect(buildConnectLink("+33 6 12 34 56 78", "salut")).toBe(
      "https://wa.me/33612345678?text=salut",
    );
  });

  it("builds the WhatsApp Web link with the opening message", () => {
    const link = buildWhatsAppWebLink();

    expect(link.startsWith("https://web.whatsapp.com/send?text=")).toBe(true);
    expect(new URL(link).searchParams.get("text")).toBe(OPENING_MESSAGE);
  });
});

describe("session message (one code only)", () => {
  it("prefers the short ref", () => {
    expect(buildSessionMessage({ shortRef: "IF654C", code: "CONNECT:abc" })).toBe(
      "Ahla ya Sahbi ! ref IF654C",
    );
  });

  it("falls back to the CONNECT code", () => {
    expect(buildSessionMessage({ shortRef: null, code: "CONNECT:abc" })).toBe(
      "Ahla ya Sahbi ! hetha code mte3i CONNECT:abc",
    );
  });

  it("never includes an invitation code", () => {
    expect(
      buildSessionMessage({ shortRef: "IF654C", code: "CONNECT:abc" }),
    ).not.toMatch(/invite/i);
  });

  it("returns an empty string without a code", () => {
    expect(buildSessionMessage({})).toBe("");
  });
});

describe("device-aware connect flow", () => {
  it("uses the QR flow on desktop widths", () => {
    expect(chooseConnectFlow(1024)).toBe("qr");
    expect(chooseConnectFlow(DESKTOP_BREAKPOINT_PX)).toBe("qr");
  });

  it("keeps the direct flow on mobile widths", () => {
    expect(chooseConnectFlow(390)).toBe("direct");
    expect(chooseConnectFlow(767)).toBe("direct");
  });
});
