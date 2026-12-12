import { describe, expect, it, vi } from "vitest";

import { extractWeb, searchWeb } from "../client";

function jsonFetch(payload: unknown, ok = true, status = 200) {
  return vi.fn(async () => ({
    ok,
    status,
    text: async () => JSON.stringify(payload),
  })) as unknown as typeof fetch;
}

describe("searchWeb", () => {
  it("uses Exa first when its key is set", async () => {
    const fetchImpl = jsonFetch({
      results: [
        { title: "Sahbi", url: "https://sahbi.tn", highlights: ["Assistant IA tunisien"] },
      ],
    });
    const out = await searchWeb({ query: "Sahbi", exaApiKey: "exa-test", fetchImpl });
    expect(out.provider).toBe("exa");
    expect(out.results[0]).toMatchObject({ title: "Sahbi", url: "https://sahbi.tn" });
    expect(out.results[0]?.snippet).toContain("Assistant IA tunisien");
  });

  it("falls back to Tavily when Exa fails", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      calls.push(String(url));
      if (String(url).includes("exa.ai")) {
        return { ok: false, status: 500, text: async () => "boom" } as Response;
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            results: [{ title: "T", url: "https://example.tn", content: "hello" }],
          }),
      } as Response;
    }) as unknown as typeof fetch;
    const out = await searchWeb({
      query: "test",
      exaApiKey: "exa-test",
      tavilyApiKey: "tv-test",
      fetchImpl,
    });
    expect(out.provider).toBe("tavily");
    expect(calls.length).toBe(2);
  });

  it("fails clearly when no provider key is configured", async () => {
    await expect(searchWeb({ query: "x" })).rejects.toThrow(/EXA_API_KEY/);
  });
});

describe("extractWeb", () => {
  it("reads pages through Exa contents", async () => {
    const fetchImpl = jsonFetch({
      results: [{ url: "https://sahbi.tn", title: "Sahbi", text: "page text" }],
    });
    const out = await extractWeb({
      urls: ["https://sahbi.tn"],
      exaApiKey: "exa-test",
      fetchImpl,
    });
    expect(out.provider).toBe("exa");
    expect(out.pages[0]?.text).toBe("page text");
  });
});
