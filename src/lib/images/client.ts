/**
 * Image generation and editing over plain HTTP.
 * - Primary: the webgen Cloudflare Worker (text-to-image and img2img, 1024
 *   for standard and 2048 for HD) when WEBGEN_URL + WEBGEN_TOKEN are set.
 * - Fallback: Pollinations (text-to-image only, free, no account).
 * Server-only; the response is validated as a real image before use.
 */

import sharp from "sharp";

const IMAGE_ENDPOINT = "https://image.pollinations.ai/prompt";
/** The free image service is occasionally flaky: one retry, fresh seed. */
const ATTEMPTS = 2;
/** Small provider watermark strip at the bottom of every Pollinations image. */
const WATERMARK_HEIGHT = 30;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const DEFAULT_POLL_INTERVAL_MS = 700;
/** The Worker marks a job failed after its own 27s budget; stop polling a bit later. */
const WORKER_WAIT_CAP_MS = 30_000;

export interface GeneratedImage {
  bytes: Uint8Array;
  mimeType: string;
}

export type ImageQuality = "standard" | "hd";

export interface GenerateImageInput {
  prompt: string;
  quality?: ImageQuality;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  seed?: number;
  /** Source image for img2img / editing (requires the webgen Worker). */
  image?: { bytes: Uint8Array; mimeType: string };
  /** Overrides for tests; defaults come from WEBGEN_URL / WEBGEN_TOKEN. */
  webgenUrl?: string;
  webgenToken?: string;
  pollIntervalMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
}

/**
 * Standard = medium quality (1024, 1 credit).
 * HD = 2K (2048, 2 credits, paid plan).
 */
const QUALITY_DIMENSIONS: Record<ImageQuality, { width: number; height: number }> = {
  standard: { width: 1024, height: 1024 },
  hd: { width: 2048, height: 2048 },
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

function workerConfig(input: GenerateImageInput): { url: string; token: string } | null {
  const url = (input.webgenUrl ?? process.env.WEBGEN_URL ?? "").trim().replace(/\/+$/, "");
  const token = (input.webgenToken ?? process.env.WEBGEN_TOKEN ?? "").trim();
  if (!url || !token) return null;
  return { url, token };
}

function joinUrl(base: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${base}${path.startsWith("/") ? "" : "/"}${path}`;
}

async function generateViaWorker(
  worker: { url: string; token: string },
  input: GenerateImageInput & { quality: ImageQuality },
  fetchImpl: typeof fetch,
  budgetMs: number,
): Promise<GeneratedImage> {
  const startedAt = Date.now();
  const deadline = startedAt + Math.max(1_000, Math.min(budgetMs, WORKER_WAIT_CAP_MS));
  const sleep =
    input.sleepImpl ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const pollIntervalMs = Math.max(10, input.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);

  const body: Record<string, unknown> = {
    kind: "image",
    prompt: input.prompt,
    quality: input.quality,
  };
  if (input.image) {
    body.image = Buffer.from(input.image.bytes).toString("base64");
    body.imageMimeType = input.image.mimeType;
  }

  const start = await fetchImpl(`${worker.url}/generate`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${worker.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(Math.max(1_000, deadline - Date.now())),
  });
  if (!start.ok) {
    throw new Error(`Image worker request failed (${start.status}).`);
  }
  const started = (await start.json()) as { id?: string; statusUrl?: string };
  const statusPath = started.statusUrl ?? (started.id ? `/jobs/${started.id}` : "");
  if (!statusPath) throw new Error("Image worker returned no job id.");

  while (true) {
    if (Date.now() >= deadline) throw new Error("Image worker timed out.");
    await sleep(pollIntervalMs);
    const remaining = Math.max(1_000, deadline - Date.now());
    const poll = await fetchImpl(joinUrl(worker.url, statusPath), {
      signal: AbortSignal.timeout(remaining),
    });
    if (!poll.ok) continue;
    const job = (await poll.json()) as { status?: string; files?: string[]; error?: string };
    if (job.status === "failed") {
      throw new Error(`Image worker failed: ${job.error ?? "unknown error"}`);
    }
    if (job.status === "done" && Array.isArray(job.files) && job.files[0]) {
      const media = await fetchImpl(job.files[0], {
        signal: AbortSignal.timeout(Math.max(1_000, deadline - Date.now())),
      });
      if (!media.ok) throw new Error(`Image download failed (${media.status}).`);
      const mimeType = (media.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
      if (!mimeType.startsWith("image/")) {
        throw new Error("Image worker returned a non-image response.");
      }
      const bytes = new Uint8Array(await media.arrayBuffer());
      if (bytes.byteLength === 0) throw new Error("Image worker returned an empty image.");
      if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("Image is too large.");
      return { bytes, mimeType };
    }
  }
}

export async function generateImage(input: GenerateImageInput): Promise<GeneratedImage> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? 30_000;
  const quality = input.quality ?? "standard";
  const startedAt = Date.now();

  const worker = workerConfig(input);
  if (worker) {
    try {
      return await generateViaWorker(worker, { ...input, quality }, fetchImpl, timeoutMs);
    } catch (error) {
      // img2img has no fallback: Pollinations is text-to-image only.
      if (input.image) throw error;
    }
  } else if (input.image) {
    throw new Error("Image editing is unavailable (image worker not configured).");
  }

  const seed = input.seed ?? Math.floor(Math.random() * 1_000_000);
  let lastError: unknown = null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      const left = Math.max(1_000, timeoutMs - (Date.now() - startedAt));
      const perAttempt = Math.max(1_000, Math.floor(left / (ATTEMPTS - attempt)));
      const image = await requestOnce(fetchImpl, {
        prompt: input.prompt,
        quality,
        timeoutMs: perAttempt,
        seed: seed + attempt,
      });
      return await stripWatermark(image);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Image generation failed.");
}
