import { describe, expect, it } from "vitest";

import { buildConnectPageHtml } from "../connect-page";

const LOGO = "data:image/png;base64,AAAA";

describe("buildConnectPageHtml", () => {
  it("pairs the Gmail mark with the real Sahbi logo and a phone-friendly button", () => {
    const html = buildConnectPageHtml({
      provider: "gmail",
      connectUrl: "https://connect.composio.dev/link/ln_1",
      logoDataUri: LOGO,
    });
    expect(html).toContain('aria-label="Gmail"');
    expect(html).toContain(LOGO);
    expect(html).toContain('href="https://connect.composio.dev/link/ln_1"');
    expect(html).toContain("المتابعة باستخدام Gmail");
    expect(html).toContain("متصفح هاتفك");
    expect(html).toContain("FX, lab.");
  });

  it("never renders a non-https target as a link", () => {
    const html = buildConnectPageHtml({
      provider: "gmail",
      connectUrl: "javascript:alert(1)",
    });
    expect(html).toContain('href="#"');
    expect(html).not.toContain("javascript:");
  });

  it("escapes an unknown provider and stays valid", () => {
    const html = buildConnectPageHtml({
      provider: "<script>alert(1)</script>",
      connectUrl: "https://example.com",
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("المتابعة باستخدام التطبيق");
  });
});
