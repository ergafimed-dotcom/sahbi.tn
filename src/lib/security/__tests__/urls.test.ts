import { describe, expect, it } from "vitest";

import { isPublicHttpsUrl } from "../urls";

describe("isPublicHttpsUrl", () => {
  it("accepts normal public https links", () => {
    expect(isPublicHttpsUrl("https://sahbi.tn/logo.png")).toBe(true);
    expect(isPublicHttpsUrl("https://cdn.example.com/a.jpg?x=1")).toBe(true);
  });

  it("refuses the local machine and private networks", () => {
    for (const url of [
      "http://sahbi.tn/a.png",
      "https://localhost/a.png",
      "https://127.0.0.1/a.png",
      "https://10.1.2.3/a.png",
      "https://192.168.1.10/a.png",
      "https://172.20.0.1/a.png",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/a.png",
      "https://user:pass@example.com/a.png",
      "not a url",
    ]) {
      expect(isPublicHttpsUrl(url), url).toBe(false);
    }
  });
});
