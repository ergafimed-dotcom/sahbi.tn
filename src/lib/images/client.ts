/**
 * Text-to-image over plain HTTP (no account, key or cookies).
 * Server-only; the response is validated as a real image before use.
 */

import sharp from "sharp";

const IMAGE_ENDPOINT = "https://image.pollinations.ai/prompt";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** The free image service is occasionally flaky: one retry, fresh seed. */
const ATTEMPTS = 2;
/** Small provider watermark strip at the bottom of every rendered image. */
const WATERMARK_HEIGHT = 30;

export interface GeneratedImage {
  bytes: Uint8Array;
  mimeType: string;
}

export type ImageQuality = "standard" | "hd";

/** Standard is Free, HD is a paid perk: same generator, bigger render. */
const QUALITY_DIMENSIONS: Record<ImageQuality, { width: number; height: number }> = {
  standard: { width: 768, height: 768 },
  hd: { width: 1280, height: 1280 },
};

/** Cuts the watermark strip off, best effort (returns the input on failure). */
async function stripWatermark(image: GeneratedImage): Promise<GeneratedImage> {
  try {
    const meta = await sharp(image.bytes).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (width === 0 || height <= WATERMARK_HEIGHT + 100) return image;

    const cropped = await sharp(image.bytes)
      .extract({ left: 0, top: 0, width, height: height - WATERMARK_HEIGHT })
      .jpeg({ quality: 90 })
      .toBuffer();
    return { bytes: new Uint8Array(cropped), mimeType: "image/jpeg" };
  } catch {
    return image;
  }
}

async function requestOnce(
  fetchImpl: typeof fetch,
  input: { prompt: string; timeoutMs: number; seed: number; quality: ImageQuality },
): Promise<GeneratedImage> {
  const dimensions = QUALITY_DIMENSIONS[input.quality];
  const params = new URLSearchParams({
    width: String(dimensions.width),
    height: String(dimensions.height),
    nologo: "true",
    seed: String(input.seed),
  });
  const url = `${IMAGE_ENDPOINT}/${encodeURIComponent(input.prompt)}?${params.toString()}`;

  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(input.timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Image request failed (${response.status}).`);
  }

  const mimeType = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
  if (!mimeType.startsWith("image/")) {
    throw new Error("Image service returned a non-image response.");
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0) throw new Error("Image service returned an empty image.");
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("Image is too large.");

  return { bytes, mimeType };
}

export async function generateImage(input: {
  prompt: string;
  quality?: ImageQuality;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  seed?: number;
}): Promise<GeneratedImage> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? 30_000;
  const quality = input.quality ?? "standard";
  const seed = input.seed ?? Math.floor(Math.random() * 1_000_000);

  let lastError: unknown = null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      const image = await requestOnce(fetchImpl, {
        prompt: input.prompt,
        quality,
        timeoutMs,
        seed: seed + attempt,
      });
      return await stripWatermark(image);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Image generation failed.");
}
