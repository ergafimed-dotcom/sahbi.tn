import { describe, expect, it, vi } from "vitest";

import {
  BROKEN_LINK_PLACEHOLDER,
  findCloudLinks,
  replaceBrokenCloudLinks,
  sanitizeOutgoingLinks,
} from "@/lib/pages/links";

const LIVE = "https://my.sahbi.tn/cloud/aaaaaaaaaaaaaaaa";
const DEAD = "https://my.sahbi.tn/cloud/bbbbbbbbbbbbbbbb";
const TAGGED = "https://my.sahbi.tn/cloud/s/aaaaaaaaaaaaaaaa";
const FLOW = "https://agent.sahbi.tn/cloud/r/bbbbbbbbbbbbbbbb";
const HALLUCINATED = "https://sahbi-pages.pages.dev/abc123";

describe("findCloudLinks", () => {
  it("finds unique cloud links on every Sahbi host", () => {
    const text = `a ${LIVE} b ${DEAD} c ${LIVE} d https://sahbi.tn/cloud/cccccccccccccccc e https://example.com/x`;
    expect(findCloudLinks(text)).toEqual([
      LIVE,
      DEAD,
      "https://sahbi.tn/cloud/cccccccccccccccc",
    ]);
  });

  it("accepts the tagged user and platform page shapes", () => {
    expect(findCloudLinks(`${TAGGED} ${FLOW} ${LIVE}`)).toEqual([TAGGED, FLOW, LIVE]);
  });

  it("does not accept a /cloud path without a page id", () => {
    expect(findCloudLinks("https://my.sahbi.tn/cloud/s")).toEqual([]);
    expect(findCloudLinks("https://agent.sahbi.tn/cloud")).toEqual([]);
  });

  it("returns nothing when there is no cloud link", () => {
    expect(findCloudLinks("salut https://sahbi.tn/docs")).toEqual([]);
  });
});

describe("replaceBrokenCloudLinks", () => {
  it("replaces a 404 link and keeps a live one", async () => {
    const fetchImpl = vi.fn(async (url: string) =>
      url === DEAD ? new Response(null, { status: 404 }) : new Response(null, { status: 200 }),
    ) as unknown as typeof fetch;

    const result = await replaceBrokenCloudLinks(`live ${LIVE} dead ${DEAD}`, { fetchImpl });

    expect(result.broken).toEqual([DEAD]);
    expect(result.text).toBe(`live ${LIVE} dead ${BROKEN_LINK_PLACEHOLDER}`);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [url, init] = (fetchImpl as unknown as { mock: { calls: [string, RequestInit][] } })
      .mock.calls[0]!;
    expect(url).toBe(LIVE);
    expect(init.method).toBe("HEAD");
  });

  it("keeps a link when the check itself fails (network doubt)", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;

    const result = await replaceBrokenCloudLinks(`dead? ${DEAD}`, { fetchImpl });

    expect(result).toEqual({ text: `dead? ${DEAD}`, broken: [] });
  });

  it("does not touch a text without cloud links", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const result = await replaceBrokenCloudLinks("سلام، شنوة الأخبار؟", { fetchImpl });
    expect(result).toEqual({ text: "سلام، شنوة الأخبار؟", broken: [] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("treats 410 as gone and never retries a 404", async () => {
    const gone = "https://my.sahbi.tn/cloud/dddddddddddddddd";
    const fetchImpl = vi.fn(async () => new Response(null, { status: 410 })) as unknown as typeof fetch;

    const result = await replaceBrokenCloudLinks(`a ${gone}`, { fetchImpl });

    expect(result.broken).toEqual([gone]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries a 5xx once and keeps the link when the server stays down", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 503 })) as unknown as typeof fetch;

    const result = await replaceBrokenCloudLinks(`a ${LIVE}`, { fetchImpl });

    expect(result).toEqual({ text: `a ${LIVE}`, broken: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("keeps the link when the retry succeeds", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      return new Response(null, { status: calls === 1 ? 502 : 200 });
    }) as unknown as typeof fetch;

    const result = await replaceBrokenCloudLinks(`a ${LIVE}`, { fetchImpl });

    expect(result).toEqual({ text: `a ${LIVE}`, broken: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe("sanitizeOutgoingLinks", () => {
  it("removes an invented pages.dev host without any network call", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    const result = await sanitizeOutgoingLinks(`شوف ${HALLUCINATED}.`, { fetchImpl });

    expect(result.text).toBe(`شوف ${BROKEN_LINK_PLACEHOLDER}.`);
    expect(result.replaced).toEqual([HALLUCINATED]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("removes a page host used with the wrong path", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    const result = await sanitizeOutgoingLinks(
      "dashboard: https://my.sahbi.tn/abcdefabcdefabcd والموقع https://sahbi.tn/tarifs",
      { fetchImpl },
    );

    expect(result.replaced).toEqual(["https://my.sahbi.tn/abcdefabcdefabcd"]);
    expect(result.text).toContain("https://sahbi.tn/tarifs");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps the public site and third-party links untouched", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const text = "site https://www.sahbi.tn et https://example.com/x";

    const result = await sanitizeOutgoingLinks(text, { fetchImpl });

    expect(result).toEqual({ text, broken: [], replaced: [] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("replaces a dead official link and reports it", async () => {
    const fetchImpl = vi.fn(
      async (url: string) =>
        new Response(null, { status: String(url).includes("bbbb") ? 404 : 200 }),
    ) as unknown as typeof fetch;

    const result = await sanitizeOutgoingLinks(`live ${LIVE} dead ${DEAD}`, { fetchImpl });

    expect(result.broken).toEqual([DEAD]);
    expect(result.replaced).toEqual([]);
    expect(result.text).toBe(`live ${LIVE} dead ${BROKEN_LINK_PLACEHOLDER}`);
  });

  it("never re-checks a link published in the same turn", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    const result = await sanitizeOutgoingLinks(`fresh ${LIVE}`, {
      fetchImpl,
      exempt: [LIVE],
    });

    expect(result).toEqual({ text: `fresh ${LIVE}`, broken: [], replaced: [] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
