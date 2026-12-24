import { describe, expect, it } from "vitest";

import {
  buildAnswerPageHtml,
  LONG_ANSWER_PAGE_THRESHOLD,
  needsExternalPage,
  renderAnswerBody,
} from "../answer";

describe("needsExternalPage", () => {
  it("sends long answers and code to a page", () => {
    expect(needsExternalPage("x".repeat(LONG_ANSWER_PAGE_THRESHOLD + 1))).toBe(true);
    expect(needsExternalPage("```html\n<div>hi</div>\n```")).toBe(true);
    expect(needsExternalPage("<!doctype html><html><body>hi</body></html>")).toBe(true);
    expect(needsExternalPage("function hello() {}")).toBe(true);
  });

  it("sends structured rich answers to a page", () => {
    expect(needsExternalPage("## أولاً\nنص\n## ثانياً\nنص\n## ثالثاً\nنص")).toBe(true);
    expect(
      needsExternalPage("| الخدمة | الثمن |\n|---|---|\n| Gmail | مجاني |"),
    ).toBe(true);
    const nineItems = Array.from({ length: 9 }, (_, i) => `- خطوة ${i + 1}`).join("\n");
    expect(needsExternalPage(nineItems)).toBe(true);
  });

  it("keeps short chat in chat", () => {
    expect(needsExternalPage("باهي، التذكير مسجّل.")).toBe(false);
    expect(needsExternalPage("1. مهمة\n2. مهمة أخرى")).toBe(false);
    expect(needsExternalPage("x".repeat(200))).toBe(false);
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

  it("renders the safe Markdown subset (headings, lists, tables, quotes, links)", () => {
    const body = renderAnswerBody(
      [
        "## الخطوات",
        "",
        "1. **افتح Gmail**",
        "2. اقرا [الدليل](https://sahbi.tn/guide)",
        "",
        "- نقطة أولى",
        "- نقطة ثانية",
        "",
        "> تنبيه مهم",
        "",
        "| الخدمة | الحالة |",
        "|---|---|",
        "| Gmail | مربوط |",
        "",
        "[رابط خطر](javascript:alert(1))",
        "<script>alert(2)</script>",
      ].join("\n"),
    );
    expect(body).toContain("<h2>الخطوات</h2>");
    expect(body).toContain("<ol><li><strong>افتح Gmail</strong></li>");
    expect(body).toContain('<a href="https://sahbi.tn/guide" target="_blank" rel="noopener noreferrer">الدليل</a>');
    expect(body).toContain("<ul><li>نقطة أولى</li><li>نقطة ثانية</li></ul>");
    expect(body).toContain("<blockquote><p>تنبيه مهم</p></blockquote>");
    expect(body).toContain("<table>");
    expect(body).toContain("<th>الخدمة</th>");
    expect(body).toContain("<td>Gmail</td>");
    expect(body).not.toContain('href="javascript');
    expect(body).not.toContain("<script>alert(2)</script>");
  });

  it("uses the content heading as the page title when no title is given", () => {
    const html = buildAnswerPageHtml({ answer: "# دليل Gmail\n\n## الخطوات\n\n1. اربط\n2. ابعث" });
    expect(html).toContain("<title>دليل Gmail · Sahbi</title>");
    expect(html).toContain("<h1>دليل Gmail</h1>");
    expect(html).not.toContain("<h2>دليل Gmail</h2>");
    expect(html).toContain("<h2>الخطوات</h2>");
  });

  it("builds a full branded, self-contained page", () => {
    const html = buildAnswerPageHtml({
      answer: "# عنوان\n\nنص طويل",
      logoDataUri: "data:image/png;base64,AAAA",
      createdAt: new Date("2026-12-11T10:00:00Z"),
    });
    expect(html).toContain("<!doctype html>");
    expect(html).toContain('lang="ar" dir="rtl"');
    expect(html).toContain("noindex");
    expect(html).toContain("data:image/png;base64,AAAA");
    expect(html).toContain("2026-12-11");
    expect(html).toContain("FX, lab.");
    expect(html).toContain("https://sahbi.tn/privacy");
    expect(html).toContain("<h1>عنوان</h1>");
    // The leading heading became the hero title, not a duplicate body heading.
    expect(html).not.toContain("<h2>عنوان</h2>");
    // Long code lines wrap instead of being cut on a phone.
    expect(html).toContain("white-space:pre-wrap");
  });
});
