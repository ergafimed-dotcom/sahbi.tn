import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";

import { generateImage } from "@/lib/images/client";

function imageResponse(bytes = [1, 2, 3], type = "image/jpeg"): Response {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { "content-type": type },
  });
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("generateImage", () => {
  it("requests the encoded prompt and returns the image bytes", async () => {
    const fetchImpl = vi.fn(async () => imageResponse());
    const image = await generateImage({
      prompt: "un chat bleu",
      seed: 7,
      webgenUrl: "",
      webgenToken: "",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(image.mimeType).toBe("image/jpeg");
    expect(Array.from(image.bytes)).toEqual([1, 2, 3]);

    const url = String((fetchImpl.mock.calls[0] as unknown[])[0]);
    expect(url).toContain("image.pollinations.ai/prompt/un%20chat%20bleu");
    expect(url).toContain("seed=7");
    expect(url).toContain("width=1024");
    expect(url).toContain("height=1024");
  });

  it("asks Pollinations for 2048x2048 when HD is requested", async () => {
    const fetchImpl = vi.fn(async () => imageResponse());
    await generateImage({
      prompt: "mer",
      quality: "hd",
      seed: 7,
      webgenUrl: "",
      webgenToken: "",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const url = String((fetchImpl.mock.calls[0] as unknown[])[0]);
    expect(url).toContain("width=2048");
    expect(url).toContain("height=2048");
  });

  it("rejects a non-image answer or an HTTP error", async () => {
    const html = vi.fn(async () => imageResponse([1], "text/html"));
    await expect(
      generateImage({
        prompt: "x",
        webgenUrl: "",
        webgenToken: "",
        fetchImpl: html as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/non-image/);

    const failing = vi.fn(async () => new Response("down", { status: 500 }));
    await expect(
      generateImage({
        prompt: "x",
        webgenUrl: "",
        webgenToken: "",
        fetchImpl: failing as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/500/);
  });

  it("rejects an empty image", async () => {
    const empty = vi.fn(async () => imageResponse([]));
    await expect(
      generateImage({
        prompt: "x",
        webgenUrl: "",
        webgenToken: "",
        fetchImpl: empty as unknown as typeof fetch,
      }),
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
      webgenUrl: "",
      webgenToken: "",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const meta = await sharp(image.bytes).metadata();
    expect(meta.height).toBe(170);
    expect(meta.width).toBe(200);
    expect(image.mimeType).toBe("image/jpeg");
  });
});

describe("generateImage through the webgen worker", () => {
  function workerFetch(options: {
    statuses?: string[];
    startFails?: boolean;
    mediaBytes?: number[];
  } = {}) {
    const statuses = options.statuses ?? ["queued", "running", "done"];
    let polls = 0;
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, init });
      if (u === "https://worker.test/generate") {
        if (options.startFails) return new Response("down", { status: 503 });
        return jsonResponse({ id: "job-1", status: "queued", statusUrl: "/jobs/job-1" }, 202);
      }
      if (u === "https://worker.test/jobs/job-1") {
        const status = statuses[Math.min(polls, statuses.length - 1)];
        polls += 1;
        if (status === "failed") {
          return jsonResponse({ status: "failed", error: "all providers failed" });
        }
        if (status === "done") {
          return jsonResponse({
            status: "done",
            files: ["https://worker.test/media/job-1-out.jpg"],
          });
        }
        return jsonResponse({ status });
      }
      if (u === "https://worker.test/media/job-1-out.jpg") {
        return imageResponse(options.mediaBytes ?? [9, 8, 7], "image/jpeg");
      }
      throw new Error(`unexpected fetch ${u}`);
    });
    return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
  }

  it("generates text-to-image through the worker and downloads the media", async () => {
    const { fetchImpl, calls } = workerFetch();
    const image = await generateImage({
      prompt: "a red fox",
      quality: "hd",
      webgenUrl: "https://worker.test/",
      webgenToken: "secret-token",
      fetchImpl,
      sleepImpl: async () => {},
      pollIntervalMs: 1,
    });

    expect(Array.from(image.bytes)).toEqual([9, 8, 7]);
    expect(image.mimeType).toBe("image/jpeg");

    const start = calls[0];
    expect(start?.url).toBe("https://worker.test/generate");
    expect(start?.init?.method).toBe("POST");
    expect((start?.init?.headers as Record<string, string>).authorization).toBe(
      "Bearer secret-token",
    );
    const body = JSON.parse(String(start?.init?.body)) as Record<string, unknown>;
    expect(body).toEqual({
      kind: "image",
      prompt: "a red fox",
      quality: "hd",
    });
    // No Pollinations call happened.
    expect(calls.some((call) => call.url.includes("pollinations"))).toBe(false);
  });

  it("sends the source image for img2img with standard quality", async () => {
    const { fetchImpl, calls } = workerFetch();
    await generateImage({
      prompt: "turn it into watercolor",
      quality: "standard",
      image: { bytes: new Uint8Array([1, 2, 3, 4]), mimeType: "image/png" },
      webgenUrl: "https://worker.test",
      webgenToken: "secret-token",
      fetchImpl,
      sleepImpl: async () => {},
      pollIntervalMs: 1,
    });
    const body = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>;
    expect(body.image).toBe(Buffer.from([1, 2, 3, 4]).toString("base64"));
    expect(body.imageMimeType).toBe("image/png");
    expect(body.quality).toBe("standard");
  });

  it("falls back to Pollinations for text-to-image when the worker fails", async () => {
    const { fetchImpl, calls } = workerFetch({ startFails: true });
    const fetchImplWithPollinations = vi.fn(
      async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).includes("pollinations")) return imageResponse([4, 5, 6]);
        return fetchImpl(url, init);
      },
    );
    const image = await generateImage({
      prompt: "a cat",
      webgenUrl: "https://worker.test",
      webgenToken: "secret-token",
      fetchImpl: fetchImplWithPollinations as unknown as typeof fetch,
      sleepImpl: async () => {},
      pollIntervalMs: 1,
    });
    expect(Array.from(image.bytes)).toEqual([4, 5, 6]);
    expect(
      calls.length + fetchImplWithPollinations.mock.calls.filter((c) => String(c[0]).includes("pollinations")).length,
    ).toBeGreaterThan(0);
  });

  it("falls back to Pollinations when the worker job fails for text-to-image", async () => {
    const { fetchImpl, calls } = workerFetch({ statuses: ["failed"] });
    const combined = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes("pollinations")) return imageResponse([4, 5, 6]);
      return fetchImpl(url, init);
    });
    const image = await generateImage({
      prompt: "a cat",
      webgenUrl: "https://worker.test",
      webgenToken: "secret-token",
      fetchImpl: combined as unknown as typeof fetch,
      sleepImpl: async () => {},
      pollIntervalMs: 1,
    });
    expect(Array.from(image.bytes)).toEqual([4, 5, 6]);
    expect(calls.some((call) => call.url.includes("/jobs/"))).toBe(true);
    expect(combined.mock.calls.some((c) => String(c[0]).includes("pollinations"))).toBe(true);
  });

  it("does not fall back to Pollinations for img2img", async () => {
    const { fetchImpl } = workerFetch({ statuses: ["failed"] });
    await expect(
      generateImage({
        prompt: "make it blue",
        image: { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/png" },
        webgenUrl: "https://worker.test",
        webgenToken: "secret-token",
        fetchImpl,
        sleepImpl: async () => {},
        pollIntervalMs: 1,
      }),
    ).rejects.toThrow(/all providers failed/);
  });

  it("refuses img2img when no worker is configured", async () => {
    await expect(
      generateImage({
        prompt: "make it blue",
        image: { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/png" },
        webgenUrl: "",
        webgenToken: "",
        fetchImpl: vi.fn() as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/worker not configured/);
  });
});
