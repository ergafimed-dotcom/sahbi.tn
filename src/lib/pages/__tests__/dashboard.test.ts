import { describe, expect, it } from "vitest";

import { buildDashboardHtml } from "../dashboard";

const data = {
  phoneMasked: "+216***99",
  credits: 235,
  plan: "free",
  referralCode: "SAHBI-8DBAA2",
  preferences: ["نحب القهوة السادة"],
  tasks: [{ title: "نتصل بالمحامي", status: "open", dueAt: "2026-12-11T10:00:00Z" }],
  integrations: [{ provider: "gmail", linkedAt: "2026-12-11T00:04:44Z" }],
  pages: [
    {
      title: "صفحة تجريبية",
      url: "https://sahbi.tn/cloud/abc",
      kind: "page",
      createdAt: "2026-12-11T01:00:00Z",
    },
  ],
};

describe("buildDashboardHtml", () => {
  it("renders the user's own numbers and sections", () => {
    const html = buildDashboardHtml(data);
    expect(html).toContain("235");
    expect(html).toContain("SAHBI-8DBAA2");
    expect(html).toContain("+216***99");
    expect(html).toContain("نحب القهوة السادة");
    expect(html).toContain("نتصل بالمحامي");
    expect(html).toContain("gmail");
    expect(html).toContain("https://sahbi.tn/cloud/abc");
    expect(html).toContain("رابط خاص بيك");
  });

  it("shows the real logo when provided, the S badge otherwise", () => {
    const withLogo = buildDashboardHtml({
      ...data,
      logoDataUri: "data:image/png;base64,AAAA",
    });
    expect(withLogo).toContain('<img src="data:image/png;base64,AAAA" alt="Sahbi">');
    expect(buildDashboardHtml(data)).toContain('class="logo">S</span>');
  });

  it("sends the owner to the interactive dashboard for deletions, without any code", () => {
    const html = buildDashboardHtml(data);
    expect(html).toContain('href="https://sahbi.tn/compte"');
    expect(html).toContain("لوحة التحكم التفاعلية");
    // A static page never carries the session: deletions happen on the site.
    expect(html).not.toMatch(/CONNECT:/);
  });

  it("escapes every injected value", () => {
    const html = buildDashboardHtml({
      ...data,
      preferences: ["<script>alert(1)</script>"],
      tasks: [{ title: "<img src=x onerror=alert(2)>", status: "open", dueAt: null }],
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("بلا موعد");
  });

  it("shows honest empty states", () => {
    const html = buildDashboardHtml({
      ...data,
      preferences: [],
      tasks: [],
      integrations: [],
      pages: [],
    });
    expect(html).toContain("ما عنديش تفضيلات محفوظة توة.");
    expect(html).toContain("ما فمّاش مهام مسجلة.");
    expect(html).toContain("ما فمّاش تطبيقات مرتبطة.");
    expect(html).toContain("ما زلت ما نشرتش حتى صفحة.");
  });
});
