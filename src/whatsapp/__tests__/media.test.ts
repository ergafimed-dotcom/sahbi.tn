import { describe, expect, it, vi } from "vitest";

import { downloadMetaMedia } from "@/whatsapp/media";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("Meta media download", () => {
  it("looks up the media, then downloads its bytes", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("graph.facebook.com")) {
        return json({
          url: "https://lookaside.example/voice",
          mime_type: "audio/ogg; codecs=opus",
          file_size: 3,
        });
      }
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    });

    const result = await downloadMetaMedia({
      mediaId: "m1",
      accessToken: "t",
      apiVersion: "v25.0",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(Array.from(result.bytes)).toEqual([1, 2, 3]);
    expect(result.mimeType).toBe("audio/ogg");
    expect(calls[1]).toBe("https://lookaside.example/voice");
  });

  it("rejects oversized media before downloading", async () => {
    const fetchImpl = vi.fn(async () => json({ url: "https://x", file_size: 999 }));
    await expect(
      downloadMetaMedia({
        mediaId: "m1",
        accessToken: "t",
        apiVersion: "v25.0",
        maxBytes: 10,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/too large/);
  });

  it("fails when the lookup has no URL", async () => {
    const fetchImpl = vi.fn(async () => json({}));
    await expect(
      downloadMetaMedia({
        mediaId: "m1",
        accessToken: "t",
        apiVersion: "v25.0",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/no URL/);
  });
});
