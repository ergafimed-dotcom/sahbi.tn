import { describe, expect, it, vi } from "vitest";

import { createSpeechSynthesizers } from "@/lib/voice/providers";

function audioResponse(): Response {
  return new Response(new Uint8Array([1, 2, 3]), {
    status: 200,
    headers: { "content-type": "audio/mpeg" },
  });
}

describe("createSpeechSynthesizers", () => {
  it("stays empty without a key or without a region", () => {
    expect(createSpeechSynthesizers({})).toEqual([]);
    expect(createSpeechSynthesizers({ azureKeys: ["k1"] })).toEqual([]);
    expect(createSpeechSynthesizers({ azureRegions: ["westeurope"] })).toEqual([]);
  });

  it("creates one Azure provider per key when a single region serves all", async () => {
    const fetchImpl = vi.fn(async () => audioResponse());
    const providers = createSpeechSynthesizers({
      azureKeys: ["k1", "k2"],
      azureRegions: ["westeurope"],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(providers.map((provider) => provider.provider)).toEqual(["azure", "azure"]);
    await providers[1]!.synthesize({ text: "باهي" });
    const [url] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("westeurope.tts.speech.microsoft.com");
  });

  it("pairs regions with keys by position", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(url);
      return audioResponse();
    });
    const providers = createSpeechSynthesizers({
      azureKeys: ["k1", "k2"],
      azureRegions: ["westeurope", "francecentral"],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await providers[0]!.synthesize({ text: "واحد" });
    await providers[1]!.synthesize({ text: "زوز" });
    expect(urls[0]).toContain("westeurope.");
    expect(urls[1]).toContain("francecentral.");
  });

  it("appends every edge gateway after the Azure keys", () => {
    const providers = createSpeechSynthesizers({
      azureKeys: ["k1"],
      azureRegions: ["westeurope"],
      edgeEndpoints: ["https://tts-one.test/", "https://tts-two.test"],
    });
    expect(providers.map((provider) => provider.provider)).toEqual([
      "azure",
      "edge",
      "edge",
    ]);
  });
});
