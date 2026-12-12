import { describe, expect, it } from "vitest";

import { normalizeGeneratedHtml, pageTitle } from "../html";

describe("normalizeGeneratedHtml", () => {
  it("strips markdown fences", () => {
    const html = normalizeGeneratedHtml("```html\n<!doctype html><html><body>hi</body></html>\n```");
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).not.toContain("```");
  });

  it("wraps a fragment into a full document", () => {
    const html = normalizeGeneratedHtml("<h1>مرحبا</h1>");
    expect(html).toContain("<html");
    expect(html).toContain("<meta charset=\"utf-8\">");
    expect(html).toContain("<h1>مرحبا</h1>");
  });
});

describe("pageTitle", () => {
  it("keeps a short clean title", () => {
    expect(pageTitle("اعمللي صفحة   ويب")).toBe("اعمللي صفحة ويب");
    expect(pageTitle("<b>poster</b>").length).toBeLessThanOrEqual(80);
  });
});
