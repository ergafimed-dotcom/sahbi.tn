import { describe, expect, it } from "vitest";

import {
  DEFAULT_COUNTRY_CODE,
  maskPhone,
  normalizePhone,
  phoneMatches,
  toWaMeLink,
} from "@/lib/phone";

describe("normalizePhone", () => {
  it("defaults to +216 for local Tunisian numbers", () => {
    expect(normalizePhone("50 123 456")).toEqual({ ok: true, e164: "+21650123456" });
    expect(DEFAULT_COUNTRY_CODE).toBe("+216");
  });

  it("keeps already-E.164 numbers", () => {
    expect(normalizePhone("+216 50 123 456")).toEqual({ ok: true, e164: "+21650123456" });
    expect(normalizePhone("+21650123456")).toEqual({ ok: true, e164: "+21650123456" });
  });

  it("strips a single leading 0 before adding the country code", () => {
    expect(normalizePhone("050 123 456")).toEqual({ ok: true, e164: "+21650123456" });
  });

  it("understands the 00 international prefix", () => {
    expect(normalizePhone("00216 50 123 456")).toEqual({ ok: true, e164: "+21650123456" });
    expect(normalizePhone("0033 6 12 34 56 78")).toEqual({ ok: true, e164: "+33612345678" });
  });

  it("accepts an explicit +33 number", () => {
    expect(normalizePhone("+33 6 12 34 56 78")).toEqual({ ok: true, e164: "+33612345678" });
  });

  it("treats a country-code-only number as already international", () => {
    expect(normalizePhone("216 50 123 456")).toEqual({ ok: true, e164: "+21650123456" });
  });

  it("honours a custom default country code", () => {
    expect(normalizePhone("6 12 34 56 78", "+33")).toEqual({ ok: true, e164: "+33612345678" });
  });

  it("rejects empty input", () => {
    expect(normalizePhone("")).toEqual({ ok: false, error: "EMPTY" });
    expect(normalizePhone("   ")).toEqual({ ok: false, error: "EMPTY" });
  });

  it("rejects invalid input", () => {
    expect(normalizePhone("abc")).toEqual({ ok: false, error: "INVALID" });
    expect(normalizePhone("+")).toEqual({ ok: false, error: "INVALID" });
    expect(normalizePhone("123")).toEqual({ ok: false, error: "INVALID" });
  });
});

describe("toWaMeLink", () => {
  it("strips formatting characters", () => {
    expect(toWaMeLink("+216 50 123 456")).toBe("https://wa.me/21650123456");
  });

  it("url-encodes the prefilled message", () => {
    expect(toWaMeLink("+21650123456", "Ahla bik")).toBe(
      "https://wa.me/21650123456?text=Ahla%20bik",
    );
    expect(toWaMeLink("+21650123456", "Ça va ?")).toBe(
      `https://wa.me/21650123456?text=${encodeURIComponent("Ça va ?")}`,
    );
  });

  it("omits the text parameter for an empty message", () => {
    expect(toWaMeLink("+21650123456", "")).toBe("https://wa.me/21650123456");
  });
});

describe("phoneMatches", () => {
  it("matches an existing identity across stored formats", () => {
    expect(phoneMatches("+21628287799", "+21628287799")).toBe(true);
    expect(phoneMatches("21628287799", "+21628287799")).toBe(true);
    expect(phoneMatches("+21628287799", "28287799")).toBe(true);
    expect(phoneMatches("28287799", "216 28 287 799")).toBe(true);
  });

  it("never matches another number or empty input", () => {
    expect(phoneMatches("+21628287799", "+21650123456")).toBe(false);
    expect(phoneMatches("", "+21628287799")).toBe(false);
    expect(phoneMatches("+21628287799", "")).toBe(false);
  });
});

describe("maskPhone", () => {
  it("masks the middle of long numbers", () => {
    expect(maskPhone("+21650123456")).toBe("+216****56");
    expect(maskPhone("50123456")).toBe("501****56");
  });

  it("fully hides very short numbers", () => {
    expect(maskPhone("12345")).toBe("***");
    expect(maskPhone("")).toBe("***");
  });
});
