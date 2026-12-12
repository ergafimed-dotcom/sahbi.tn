/**
 * Turns a legacy agent answer into real WhatsApp media.
 *
 * Two cases, in order:
 * 1. the answer carries a direct public image URL -> download it and send it
 *    as a WhatsApp image (the text answer is then replaced by the image);
 * 2. the answer references local artifacts written during this turn -> send
 *    each fresh file (image as image, everything else as a document) and let
 *    the text answer follow, since it explains the files.
 *
 * Extracted from the webhook route so the rules (https only, size cap, mime
 * check, freshness) are unit tested without Meta or the filesystem.
 * Never throws: a delivery problem must not swallow the text answer.
 */

import { isPublicHttpsUrl } from "@/lib/security/urls";

import { parseFileReferences } from "./agent-files";
import { findImageUrl } from "./images";

const MAX_MEDIA_BYTES = 5 * 1024 * 1024;

export interface AgentArtifact {
  bytes: Uint8Array;
  mimeType: string;
  filename: string;
  isImage: boolean;
}

export interface AgentDeliveryDeps {
  /** Uploads bytes to Meta and returns the media id. */
  upload(input: { bytes: Uint8Array; mimeType: string }): Promise<string>;
  sendImage(input: { to: string; mediaId: string; caption: string }): Promise<void>;
  sendDocument(input: { to: string; mediaId: string; filename: string }): Promise<void>;
  /** Fresh local files referenced by the answer (never another user's files). */
  resolveFiles(refs: string[], since: number): Promise<AgentArtifact[]>;
  logger: { warn(event: string, fields?: Record<string, unknown>): void };
  fetchImpl?: typeof fetch;
}

export type DeliverAgentAnswer = (input: {
  phone: string;
  answer: string;
  since: number;
}) => Promise<boolean>;

export function createAgentFileDelivery(deps: AgentDeliveryDeps): DeliverAgentAnswer {
  const fetchImpl = deps.fetchImpl ?? fetch;

  return async ({ phone, answer, since }) => {
    // A direct image URL: send the picture instead of a bare link.
    const url = findImageUrl(answer);
    if (url && isPublicHttpsUrl(url)) {
      try {
        const response = await fetchImpl(url, {
          signal: AbortSignal.timeout(30_000),
          redirect: "error",
        });
        if (!response.ok) return false;
        const length = Number(response.headers.get("content-length") ?? "0");
        if (length > MAX_MEDIA_BYTES) return false;
        const mimeType = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
        if (!mimeType.startsWith("image/")) return false;
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_MEDIA_BYTES) return false;
        const mediaId = await deps.upload({ bytes, mimeType });
        await deps.sendImage({ to: phone, mediaId, caption: "هاك التصميم 😎" });
        return true;
      } catch (error) {
        deps.logger.warn("whatsapp.agent_image_delivery_failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // Local artifacts written by the agent (PNG, SVG, PDF...): send the real
    // file, never just its name. The resolver enforces the fresh-file rule.
    const refs = parseFileReferences(answer);
    if (refs.length === 0) return false;

    const files = await deps.resolveFiles(refs, since).catch(() => []);
    for (const file of files) {
      try {
        const mediaId = await deps.upload({ bytes: file.bytes, mimeType: file.mimeType });
        if (file.isImage) {
          await deps.sendImage({ to: phone, mediaId, caption: file.filename });
        } else {
          await deps.sendDocument({ to: phone, mediaId, filename: file.filename });
        }
      } catch (error) {
        deps.logger.warn("whatsapp.agent_file_send_failed", {
          filename: file.filename,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    // The text answer still goes out: it explains the delivered files.
    return false;
  };
}
