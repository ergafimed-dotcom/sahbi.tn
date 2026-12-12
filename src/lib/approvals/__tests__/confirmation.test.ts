import { describe, expect, it } from "vitest";

import {
  isExplicitConfirmation,
  isExplicitRefusal,
} from "@/lib/approvals/confirmation";

describe("isExplicitConfirmation", () => {
  it.each(["أكد", "اكد", "نعم", "أيوه", "واه", "موافق", "بعثو", "ابعثها", "send it", "OK"])(
    "accepts %s",
    (text) => {
      expect(isExplicitConfirmation(text)).toBe(true);
    },
  );

  it("rejects a sentence that merely contains a yes", () => {
    expect(isExplicitConfirmation("نعم، اما بعثها غدوة")).toBe(false);
    expect(isExplicitConfirmation("أكدلي واش صار")).toBe(false);
  });

  it("does not treat the ambiguous «ماشي» as a yes", () => {
    expect(isExplicitConfirmation("ماشي")).toBe(false);
  });
});

describe("isExplicitRefusal", () => {
  it("recognises a bare no", () => {
    expect(isExplicitRefusal("لا")).toBe(true);
    expect(isExplicitRefusal("ألغي")).toBe(true);
  });

  it("does not fire on a longer sentence", () => {
    expect(isExplicitRefusal("لا، خلّيها للغدوة")).toBe(false);
  });
});
