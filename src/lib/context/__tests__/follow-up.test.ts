import { describe, expect, it } from "vitest";

import { buildUserTurn, isFollowUp } from "@/lib/context/follow-up";

const history = [
  { role: "user" as const, text: "نحب خطة سفر لتونس 3 أيام" },
  { role: "model" as const, text: "هاك خطة مبدئية..." },
];

describe("isFollowUp", () => {
  it.each(["كمّل", "بدلو", "ترجملي", "لخّص", "زيدلي", "كمّل الخطة"])(
    "recognises %s",
    (text) => {
      expect(isFollowUp(text)).toBe(true);
    },
  );

  it("does not treat a normal request as a follow-up", () => {
    expect(isFollowUp("شنوة الطقس في تونس")).toBe(false);
  });
});

describe("buildUserTurn", () => {
  it("points a short follow-up at the previous user topic", () => {
    const turn = buildUserTurn("كمّل", history);
    expect(turn).toContain("خطة سفر");
    expect(turn).toContain("كمّل");
  });

  it("leaves a normal message untouched", () => {
    expect(buildUserTurn("شنوة الطقس", history)).toBe("شنوة الطقس");
  });

  it("does nothing when there is no previous user turn", () => {
    expect(buildUserTurn("كمّل", [])).toBe("كمّل");
  });

  it("skips empty historical content", () => {
    expect(
      buildUserTurn("كمّل", [
        { role: "user", text: "   " },
        { role: "model", text: "..." },
      ]),
    ).toBe("كمّل");
  });
});
