import { describe, expect, it, vi } from "vitest";

import { createAgentFileDelivery, type AgentArtifact } from "@/whatsapp/agent-delivery";

function harness(options: {
  files?: AgentArtifact[];
  fetchImpl?: typeof fetch;
  uploadFails?: boolean;
}) {
  const upload = vi.fn(async ({ bytes }: { bytes: Uint8Array; mimeType: string }) => {
    if (options.uploadFails) throw new Error("upload refused");
    return `media-${bytes.byteLength}`;
  });
  const sendImage = vi.fn(async () => {});
  const sendDocument = vi.fn(async () => {});
  const resolveFiles = vi.fn(async () => options.files ?? []);
  const warn = vi.fn();

  const deliver = createAgentFileDelivery({
    upload,
    sendImage,
    sendDocument,
    resolveFiles,
    logger: { warn },
    fetchImpl: options.fetchImpl,
  });

  return { deliver, upload, sendImage, sendDocument, resolveFiles, warn };
}

describe("agent media delivery", () => {
  it("sends a direct https image URL as a WhatsApp image", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "image/png", "content-length": "3" },
      }),
    ) as unknown as typeof fetch;
    const { deliver, upload, sendImage, resolveFiles } = harness({ fetchImpl });

    const delivered = await deliver({
      phone: "+21628287799",
      answer: "هاك التصميم: https://cdn.example.com/a.png",
      since: Date.now(),
    });

    expect(delivered).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledWith({
      bytes: expect.any(Uint8Array),
      mimeType: "image/png",
    });
    expect(sendImage).toHaveBeenCalledWith({
      to: "+21628287799",
      mediaId: "media-3",
      caption: expect.stringContaining("التصميم"),
    });
    expect(resolveFiles).not.toHaveBeenCalled();
  });

  it("refuses a non-image response and stays quiet", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response("<html></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    ) as unknown as typeof fetch;
    const { deliver, sendImage } = harness({ fetchImpl });

    const delivered = await deliver({
      phone: "+21628287799",
      answer: "https://cdn.example.com/page",
      since: Date.now(),
    });

    expect(delivered).toBe(false);
    expect(sendImage).not.toHaveBeenCalled();
  });

  it("sends local artifacts and still lets the text answer follow", async () => {
    const files: AgentArtifact[] = [
      {
        bytes: new Uint8Array([1, 2, 3, 4]),
        mimeType: "image/svg+xml",
        filename: "poster.svg",
        isImage: true,
      },
      {
        bytes: new Uint8Array([5, 6]),
        mimeType: "application/pdf",
        filename: "devis.pdf",
        isImage: false,
      },
    ];
    const { deliver, sendImage, sendDocument, resolveFiles } = harness({ files });

    const delivered = await deliver({
      phone: "+21628287799",
      answer: "خدمتلك الملفات: poster.svg و devis.pdf",
      since: 1_700_000_000_000,
    });

    expect(resolveFiles).toHaveBeenCalledWith(
      ["poster.svg", "devis.pdf"],
      1_700_000_000_000,
    );
    expect(sendImage).toHaveBeenCalledWith({
      to: "+21628287799",
      mediaId: "media-4",
      caption: "poster.svg",
    });
    expect(sendDocument).toHaveBeenCalledWith({
      to: "+21628287799",
      mediaId: "media-2",
      filename: "devis.pdf",
    });
    // False: the caller must still send the explanatory text.
    expect(delivered).toBe(false);
  });

  it("logs a warn and keeps the text when the upload fails", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(new Uint8Array([1]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
    ) as unknown as typeof fetch;
    const { deliver, warn } = harness({ fetchImpl, uploadFails: true });

    const delivered = await deliver({
      phone: "+21628287799",
      answer: "https://cdn.example.com/a.jpg",
      since: Date.now(),
    });

    expect(delivered).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      "whatsapp.agent_image_delivery_failed",
      expect.objectContaining({ error: "upload refused" }),
    );
  });
});
