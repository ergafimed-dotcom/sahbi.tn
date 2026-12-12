/** Downloads inbound media (voice notes, images...) from Meta's servers. */

export interface MetaMediaDownload {
  bytes: Uint8Array;
  mimeType: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function downloadMetaMedia(input: {
  mediaId: string;
  accessToken: string;
  apiVersion: string;
  fetchImpl?: typeof fetch;
  maxBytes?: number;
}): Promise<MetaMediaDownload> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const maxBytes = input.maxBytes ?? 10 * 1024 * 1024;
  const headers = { authorization: `Bearer ${input.accessToken}` };

  const lookup = await fetchImpl(
    `https://graph.facebook.com/${input.apiVersion}/${encodeURIComponent(input.mediaId)}`,
    { headers, signal: AbortSignal.timeout(30_000) },
  );
  if (!lookup.ok) throw new Error(`Meta media lookup failed (${lookup.status}).`);

  const metadata: unknown = await lookup.json();
  if (!isRecord(metadata) || typeof metadata.url !== "string") {
    throw new Error("Meta media lookup returned no URL.");
  }
  if (typeof metadata.file_size === "number" && metadata.file_size > maxBytes) {
    throw new Error("Media is too large.");
  }

  const download = await fetchImpl(metadata.url, {
    headers,
    signal: AbortSignal.timeout(30_000),
  });
  if (!download.ok) throw new Error(`Meta media download failed (${download.status}).`);

  const bytes = new Uint8Array(await download.arrayBuffer());
  if (bytes.byteLength > maxBytes) throw new Error("Media is too large.");

  return {
    bytes,
    // Meta may send a parameterised type («audio/ogg; codecs=opus»): every
    // consumer (Gemini, uploads) expects the base type only.
    mimeType:
      (typeof metadata.mime_type === "string" ? metadata.mime_type : "audio/ogg")
        .split(";")[0]
        ?.trim()
        .toLowerCase() || "audio/ogg",
  };
}
