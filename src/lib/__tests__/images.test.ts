import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";

import { generateImage } from "@/lib/images/client";

function imageResponse(bytes = [1, 2, 3], type = "image/jpeg"): Response {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { "content-type": type },
  });
}

describe("generateImage", () => {
  it("requests the encoded prompt and returns the image bytes", async () => {
    const fetchImpl = vi.fn(async () => imageResponse());
    const image = await generateImage({
      prompt: "un chat bleu",
      seed: 7,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(image.mimeType).toBe("image/jpeg");
    expect(Array.from(image.bytes)).toEqual([1, 2, 3]);

    const url = String((fetchImpl.mock.calls[0] as unknown[])[0]);
    expect(url).toContain("image.pollinations.ai/prompt/un%20chat%20bleu");
    expect(url).toContain("seed=7");
  });

  it("rejects a non-image answer or an HTTP error", async () => {
    const html = vi.fn(async () => imageResponse([1], "text/html"));
    await expect(
      generateImage({ prompt: "x", fetchImpl: html as unknown as typeof fetch }),
    ).rejects.toThrow(/non-image/);

    const failing = vi.fn(async () => new Response("down", { status: 500 }));
    await expect(
      generateImage({ prompt: "x", fetchImpl: failing as unknown as typeof fetch }),
    ).rejects.toThrow(/500/);
  });

  it("rejects an empty image", async () => {
    const empty = vi.fn(async () => imageResponse([]));
    await expect(
      generateImage({ prompt: "x", fetchImpl: empty as unknown as typeof fetch }),
    ).rejects.toThrow(/empty/);
  });

  it("strips the watermark strip from a real image", async () => {
    const source = await sharp({
      create: { width: 200, height: 200, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .jpeg()
      .toBuffer();
    const fetchImpl = vi.fn(
      async () =>
        new Response(new Uint8Array(source), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
    );

    const image = await generateImage({
      prompt: "x",
      seed: 1,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const meta = await sharp(image.bytes).metadata();
    expect(meta.height).toBe(170);
    expect(meta.width).toBe(200);
    expect(image.mimeType).toBe("image/jpeg");
  });
});
