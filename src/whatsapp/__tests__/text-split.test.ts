import { describe, expect, it } from "vitest";

import { splitMessage } from "@/whatsapp/text-split";

const SAMPLE =
  "جملة أولى. جملة ثانية! جملة ثالثة؟ وبعد هذا رابط https://example.com/a/b?c=1&d=2 ورقم 3.14159 ونهاية.";

function codePoints(text: string): number {
  return Array.from(text).length;
}

describe("splitMessage", () => {
  it("returns short text untouched", () => {
    expect(splitMessage("سلام", 100)).toEqual(["سلام"]);
    expect(splitMessage("", 100)).toEqual([""]);
  });

  it("rejects a non-positive limit", () => {
    expect(() => splitMessage("x", 0)).toThrow(/positive/);
  });

  it.each([10, 25, 40, 60])("never exceeds %i chars and keeps the exact text", (limit) => {
    const chunks = splitMessage(SAMPLE, limit);
    expect(chunks.join("")).toBe(SAMPLE);
    for (const chunk of chunks) {
      expect(codePoints(chunk)).toBeLessThanOrEqual(limit);
    }
  });

  it("never cuts a URL or a decimal number in the middle", () => {
    const chunks = splitMessage(SAMPLE, 40);
    const url = "https://example.com/a/b?c=1&d=2";
    expect(chunks.filter((chunk) => chunk.includes(url))).toHaveLength(1);
    expect(chunks.filter((chunk) => chunk.includes("3.14159"))).toHaveLength(1);
  });

  it("prefers sentence boundaries when they fit", () => {
    const chunks = splitMessage("أولى. ثانية. ثالثة. رابعة.", 20);
    for (const chunk of chunks.slice(0, -1)) {
      expect(chunk.trimEnd().endsWith(".")).toBe(true);
    }
  });

  it("does not cut words when a sentence can be split", () => {
    const text = "كلمة ".repeat(30).trim();
    const chunks = splitMessage(text, 20);
    for (const chunk of chunks) {
      for (const word of chunk.trim().split(" ")) {
        expect(word).toBe("كلمة");
      }
    }
  });

  it("hard-splits an unbreakable token in balanced pieces", () => {
    const chunks = splitMessage("a".repeat(10), 4);
    expect(chunks.map(codePoints)).toEqual([4, 3, 3]);
  });

  it("never cuts an emoji in half", () => {
    const chunks = splitMessage("😀😀😀", 2);
    expect(chunks).toEqual(["😀😀", "😀"]);
  });
});
