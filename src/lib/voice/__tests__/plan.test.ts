import { describe, expect, it } from "vitest";

import {
  estimateSpeechSeconds,
  normalizeClipSeconds,
  planVoiceClips,
  settleVoiceBudget,
  splitSentences,
  voiceBudget,
} from "@/lib/voice/plan";

describe("voiceBudget", () => {
  it("clamps used seconds into the allowance", () => {
    expect(voiceBudget(120, -5)).toMatchObject({ usedSeconds: 0, remainingSeconds: 120 });
    expect(voiceBudget(120, 130)).toMatchObject({ usedSeconds: 120, remainingSeconds: 0 });
  });
});

describe("normalizeClipSeconds", () => {
  it("accepts only the 5/15/25 caps", () => {
    expect(normalizeClipSeconds(3)).toBe(5);
    expect(normalizeClipSeconds(10)).toBe(15);
    expect(normalizeClipSeconds(30)).toBe(25);
    expect(normalizeClipSeconds(undefined)).toBe(15);
  });
});

describe("estimateSpeechSeconds", () => {
  it("uses the Tunisian Arabic pace and rounds up", () => {
    // 12 words / 2.4 = 5 s, plus one sentence pause.
    const text = "واحد زوز ثلاثة أربعة خمسة ستة سبعة ثمانية تسعة عشرة حداش طناش.";
    expect(estimateSpeechSeconds(text)).toBeGreaterThanOrEqual(5.4);
  });

  it("is zero for empty text", () => {
    expect(estimateSpeechSeconds("   ")).toBe(0);
  });
});

describe("splitSentences", () => {
  it("keeps punctuation and splits on new lines", () => {
    expect(splitSentences("باهي. نمشي توة؟\nبعد")).toEqual([
      "باهي.",
      "نمشي توة؟",
      "بعد",
    ]);
  });
});

describe("planVoiceClips", () => {
  it("packs short sentences together under the cap", () => {
    const clips = planVoiceClips("باهي. نمشي توة. نكلمك بعد.", { capSeconds: 15 });
    expect(clips).toHaveLength(1);
    expect(clips[0]!.maxSeconds).toBe(15);
  });

  it("never exceeds the requested cap", () => {
    const text = [
      "هاذا سطر طويل برشا فيه كلام ياسر على خدمة اليوم والمشاريع.",
      "وهاذا سطر آخر زادة فيه تفاصيل على المواعيد والتذكيرات.",
      "وسطر ثالث قصير.",
    ].join(" ");
    const clips = planVoiceClips(text, { capSeconds: 5 });
    expect(clips.length).toBeGreaterThan(1);
    for (const clip of clips) {
      expect(clip.estimatedSeconds).toBeLessThanOrEqual(5);
      expect(clip.text.length).toBeGreaterThan(0);
    }
  });

  it("stops at the remaining allowance", () => {
    const clips = planVoiceClips(
      "جملة أولى قصيرة. جملة ثانية قصيرة. جملة ثالثة قصيرة.",
      { capSeconds: 5, maxTotalSeconds: 2 },
    );
    expect(clips).toEqual([]);
  });
});

describe("settleVoiceBudget", () => {
  it("refunds the unused reservation", () => {
    const settled = settleVoiceBudget(voiceBudget(120, 10), 20, 12);
    expect(settled.usedSeconds).toBe(22);
    expect(settled.remainingSeconds).toBe(98);
  });

  it("never charges more than reserved", () => {
    const settled = settleVoiceBudget(voiceBudget(120, 10), 20, 30);
    expect(settled.usedSeconds).toBe(30);
  });
});
