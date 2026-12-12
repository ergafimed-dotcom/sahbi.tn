import { describe, expect, it, vi } from "vitest";

import {
  BROKEN_LINK_PLACEHOLDER,
  findCloudLinks,
  replaceBrokenCloudLinks,
} from "@/lib/pages/links";

const LIVE = "https://my.sahbi.tn/cloud/aaaaaaaaaaaaaaaa";
const DEAD = "https://my.sahbi.tn/cloud/bbbbbbbbbbbbbbbb";

describe("findCloudLinks", () => {
  it("finds unique cloud links on every Sahbi host", () => {
    const text = `a ${LIVE} b ${DEAD} c ${LIVE} d https://sahbi.tn/cloud/cccccccccccccccc e https://example.com/x`;
    expect(findCloudLinks(text)).toEqual([
      LIVE,
      DEAD,
      "https://sahbi.tn/cloud/cccccccccccccccc",
    ]);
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
});
