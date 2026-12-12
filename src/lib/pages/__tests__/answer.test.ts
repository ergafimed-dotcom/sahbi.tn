import { describe, expect, it } from "vitest";

import { buildAnswerPageHtml, needsExternalPage, renderAnswerBody } from "../answer";

describe("needsExternalPage", () => {
  it("sends long answers and code to a page", () => {
    expect(needsExternalPage("x".repeat(1001))).toBe(true);
    expect(needsExternalPage("```html\n<div>hi</div>\n```")).toBe(true);
    expect(needsExternalPage("<!doctype html><html><body>hi</body></html>")).toBe(true);
    expect(needsExternalPage("function hello() {}")).toBe(true);
  });

  it("keeps short chat in chat", () => {
    expect(needsExternalPage("باهي، التذكير مسجّل.")).toBe(false);
    expect(needsExternalPage("1. مهمة\n2. مهمة أخرى")).toBe(false);
  });
});

describe("answer page", () => {
  it("escapes user content and styles fenced code", () => {
    const body = renderAnswerBody("مرحبا\n\n```html\n<script>alert(1)</script>\n```\n\nبسلامة");
    expect(body).toContain("<p>مرحبا</p>");
    expect(body).toContain("<pre><code class=\"lang-html\">&lt;script&gt;");
    expect(body).not.toContain("<script>alert(1)</script>");
    expect(body).toContain("<p>بسلامة</p>");
  });

  it("builds a full branded, self-contained page", () => {
    const html = buildAnswerPageHtml({
      answer: "# عنوان\n\nنص طويل",
      logoDataUri: "data:image/png;base64,AAAA",
      createdAt: new Date("2026-12-11T10:00:00Z"),
    });
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("data:image/png;base64,AAAA");
    expect(html).toContain("2026-12-11");
    expect(html).toContain("FX, lab.");
    expect(html).toContain("https://sahbi.tn/privacy");
    // Long code lines wrap instead of being cut on a phone.
    expect(html).toContain("white-space:pre-wrap");
  });
});
