import { describe, expect, it } from "vitest";

import {
  findImageUrl,
  parseImageEditRequest,
  parseImageRequest,
  wantsHighResolution,
} from "@/whatsapp/images";

describe("parseImageRequest", () => {
  it("extracts the description from an Arabic request", () => {
    expect(parseImageRequest("اصنع لي صورة قطة زرقاء")).toEqual({
      kind: "generate",
      prompt: "قطة زرقاء",
    });
  });

  it("accepts a bare draw verb", () => {
    expect(parseImageRequest("ارسم لي بحر و نخلة")).toEqual({
      kind: "generate",
      prompt: "بحر و نخلة",
    });
  });

  it("understands capability phrasings like 'تنجم تعملي صورة'", () => {
    expect(parseImageRequest("تنجم تعملي صورة قطة")).toEqual({
      kind: "generate",
      prompt: "قطة",
    });
    expect(parseImageRequest("انشاء صورة بحر")).toEqual({
      kind: "generate",
      prompt: "بحر",
    });
  });

  it("understands French and English", () => {
    expect(parseImageRequest("génère une image de mer")).toEqual({
      kind: "generate",
      prompt: "mer",
    });
    expect(parseImageRequest("draw me a cat")).toEqual({
      kind: "generate",
      prompt: "cat",
    });
  });

  it("understands the darja word تصويرة", () => {
    expect(parseImageRequest("حضّرلي تصويرة")).toEqual({ kind: "needs_prompt" });
    expect(parseImageRequest("حضّرلي تصويرة قطة")).toEqual({
      kind: "generate",
      prompt: "قطة",
    });
  });

  it("asks for a description when the request is empty", () => {
    expect(parseImageRequest("اعمل صورة")).toEqual({ kind: "needs_prompt" });
  });

  it("leaves ordinary chat alone", () => {
    expect(parseImageRequest("ابعثلي صورة")).toBeNull();
    expect(parseImageRequest("شنوة معنى صورة؟")).toBeNull();
    expect(parseImageRequest("كيفاش نعمل صورة بروفيل؟")).toBeNull();
    expect(parseImageRequest("سلام عليكم")).toBeNull();
  });
});

describe("parseImageEditRequest", () => {
  it("detects Tunisian/Arabic edit commands on an attached image", () => {
    expect(parseImageEditRequest("حوّلها إلى رسمة مائية")).toEqual({
      kind: "edit",
      prompt: "حوّلها إلى رسمة مائية",
    });
    expect(parseImageEditRequest("عدّلها وخليها ملونة أكثر")).toEqual({
      kind: "edit",
      prompt: "عدّلها وخليها ملونة أكثر",
    });
    expect(parseImageEditRequest("احذف الخلفية")).toEqual({
      kind: "edit",
      prompt: "احذف الخلفية",
    });
    expect(parseImageEditRequest("زيد شمس في السماء")).toEqual({
      kind: "edit",
      prompt: "زيد شمس في السماء",
    });
  });

  it("detects French and English edit instructions", () => {
    expect(parseImageEditRequest("turn this into a watercolor painting")).toEqual({
      kind: "edit",
      prompt: "turn this into a watercolor painting",
    });
    expect(parseImageEditRequest("make it black and white")).toEqual({
      kind: "edit",
      prompt: "make it black and white",
    });
    expect(parseImageEditRequest("supprime le fond")).toEqual({
      kind: "edit",
      prompt: "supprime le fond",
    });
  });

  it("asks what to change when the command has no instruction", () => {
    expect(parseImageEditRequest("حوّلها")).toEqual({ kind: "needs_prompt" });
    expect(parseImageEditRequest("عدّلها")).toEqual({ kind: "needs_prompt" });
    expect(parseImageEditRequest("edit it")).toEqual({ kind: "needs_prompt" });
  });

  it("leaves ordinary captions and questions to the vision model", () => {
    expect(parseImageEditRequest("شنوة هاذي؟")).toBeNull();
    expect(parseImageEditRequest("كيفاش نبدّل الخلفية؟")).toBeNull();
    expect(parseImageEditRequest("هاي فاتورة الماء")).toBeNull();
    expect(parseImageEditRequest("شكراً")).toBeNull();
    expect(parseImageEditRequest("")).toBeNull();
  });
});

describe("wantsHighResolution", () => {
  it("detects HD / high-resolution wording in both languages", () => {
    expect(wantsHighResolution("اعمللي صورة HD للبحر")).toBe(true);
    expect(wantsHighResolution("صورة بجودة عالية")).toBe(true);
    expect(wantsHighResolution("image en haute résolution")).toBe(true);
    expect(wantsHighResolution("a 4k cat")).toBe(true);
    expect(wantsHighResolution("اعمللي صورة 2K للبحر")).toBe(true);
  });

  it("leaves standard requests alone", () => {
    expect(wantsHighResolution("اعمللي صورة قطة")).toBe(false);
    expect(wantsHighResolution("صور متوسطة الجودة")).toBe(false);
    expect(wantsHighResolution("draw me a cat")).toBe(false);
  });
});

describe("findImageUrl", () => {
  it("finds a direct image link, markdown and query string included", () => {
    const url =
      "https://export-download.canva.com/abc/def/-1/0-123.png?X-Amz-Signature=deadbeef&X-Amz-Expires=21123";
    expect(findImageUrl(`Voilà: [BECHKIR.png](${url})`)).toBe(url);
  });

  it("ignores non-image links", () => {
    expect(findImageUrl("ليتك: https://canva.link/j0clbr879av6ogk")).toBeNull();
    expect(findImageUrl("ما فماش رابط")).toBeNull();
  });

  it("unescapes &amp; and drops trailing sentence punctuation", () => {
    expect(
      findImageUrl("هنا: https://x.example/a.png?X-Amz-Signature=abc&amp;X-Amz-Expires=60."),
    ).toBe("https://x.example/a.png?X-Amz-Signature=abc&X-Amz-Expires=60");
  });

  it("prefers the full markdown target over a truncated visible text", () => {
    const full = "https://x.example/a.png?X-Amz-Credential=abc&X-Amz-Signature=def";
    expect(findImageUrl(`[https://x.example/a.png?X-Amz-Credential=abc](${full})`)).toBe(full);
  });
});
