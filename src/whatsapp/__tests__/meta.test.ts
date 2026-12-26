import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  chunkMetaText,
  fitsSingleMetaMessage,
  markMetaMessageRead,
  parseMetaMessages,
  parseMetaStatuses,
  parseMetaTextMessages,
  sendMetaImage,
  sendMetaReaction,
  sendMetaTemplate,
  sendMetaText,
  sendMetaTypingIndicator,
  uploadMetaMedia,
  verifyMetaSignature,
} from "@/whatsapp/meta";
import { chunkPauseMs } from "@/whatsapp/rhythm";

function signature(body: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

describe("Meta signature", () => {
  it("accepts the matching sha256 signature", () => {
    const body = '{"hello":"world"}';
    expect(verifyMetaSignature(body, signature(body, "s3cret"), "s3cret")).toBe(true);
  });

  it("rejects a wrong, malformed or missing signature", () => {
    const body = "{}";
    expect(verifyMetaSignature(body, signature(body, "other"), "s3cret")).toBe(false);
    expect(verifyMetaSignature(body, "sha256=abc", "s3cret")).toBe(false);
    expect(verifyMetaSignature(body, null, "s3cret")).toBe(false);
  });
});

describe("Meta parsing", () => {
  const payload = {
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                { id: "wamid.1", from: "21628287799", type: "text", text: { body: "Ahla" }, timestamp: "1790000000" },
                { id: "wamid.2", from: "21628287799", type: "image", image: { id: "x" } },
              ],
              statuses: [{ id: "wamid.0", status: "read" }],
            },
          },
        ],
      },
    ],
  };

  it("extracts text messages and ignores statuses/non-text", () => {
    const messages = parseMetaTextMessages(payload);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ messageId: "wamid.1", from: "21628287799", text: "Ahla" });
  });

  it("extracts audio messages with their media id", () => {
    const messages = parseMetaMessages({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: "wamid.a",
                    from: "21628287799",
                    type: "audio",
                    audio: { id: "media-1", mime_type: "audio/ogg" },
                    timestamp: "1790000000",
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      kind: "audio",
      messageId: "wamid.a",
      mediaId: "media-1",
      mimeType: "audio/ogg",
    });
  });

  it("extracts image and document messages with caption and filename", () => {
    const messages = parseMetaMessages({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: "wamid.img",
                    from: "21628287799",
                    type: "image",
                    image: { id: "media-img", mime_type: "image/jpeg", caption: "فاتورة الماء" },
                    timestamp: "1790000000",
                  },
                  {
                    id: "wamid.doc",
                    from: "21628287799",
                    type: "document",
                    document: {
                      id: "media-doc",
                      mime_type: "application/pdf",
                      filename: "facture.pdf",
                    },
                    timestamp: "1790000001",
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({
      kind: "image",
      mediaId: "media-img",
      mimeType: "image/jpeg",
      caption: "فاتورة الماء",
    });
    expect(messages[1]).toMatchObject({
      kind: "document",
      mediaId: "media-doc",
      mimeType: "application/pdf",
      filename: "facture.pdf",
    });
  });

  it("never throws on malformed payloads", () => {
    expect(parseMetaTextMessages(null)).toEqual([]);
    expect(parseMetaTextMessages({ entry: "nope" })).toEqual([]);
    expect(parseMetaTextMessages({ entry: [{ changes: [{ value: { messages: [{}] } }] }] })).toEqual([]);
  });
});

describe("Meta chunking", () => {
  it("splits long text and keeps every character", () => {
    const text = "a".repeat(5000);
    const chunks = chunkMetaText(text, 4096);
    expect(chunks).toHaveLength(2);
    expect(chunks.join("")).toBe(text);
  });

  it("does not split an emoji in half", () => {
    const chunks = chunkMetaText("😀😀😀", 2);
    expect(chunks).toEqual(["😀😀", "😀"]);
  });
});

describe("Meta sending", () => {
  it("posts each chunk with the bearer token", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await sendMetaText(
      { to: "+21628287799", text: "a".repeat(4097) },
      { accessToken: "t", phoneNumberId: "123", apiVersion: "v21.0", fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const first = fetchImpl.mock.calls[0] as unknown[];
    expect(String(first[0])).toBe("https://graph.facebook.com/v21.0/123/messages");
  });

  it("splits at meaning and pauses between batches", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const sleeps: number[] = [];
    const text = "هذه جملة قصيرة. ".repeat(400);

    await sendMetaText(
      { to: "+21628287799", text, pauseMs: chunkPauseMs },
      {
        accessToken: "t",
        phoneNumberId: "123",
        apiVersion: "v21.0",
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      },
    );

    const bodies = fetchImpl.mock.calls.map((call) => {
      const init = (call as unknown[])[1] as RequestInit;
      return (JSON.parse(String(init.body)) as { text: { body: string } }).text.body;
    });
    expect(bodies.length).toBeGreaterThan(1);
    expect(bodies.join("")).toBe(text);
    for (const body of bodies) {
      expect(Array.from(body).length).toBeLessThanOrEqual(4096);
      // Sentence-end cuts, never mid-word.
      expect(body.endsWith(" ") || body.endsWith(".")).toBe(true);
    }
    expect(sleeps).toEqual(
      Array.from({ length: bodies.length - 1 }, (_, index) => chunkPauseMs(index + 1)),
    );
    // The gradient really grows before it caps.
    expect(sleeps[0]).toBe(900);
    if (sleeps.length > 1) expect(sleeps[1]).toBe(1_050);
    for (const pause of sleeps) expect(pause).toBeLessThanOrEqual(1_400);
  });

  it("renews the typing indicator between batches when the inbound id is known", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const sleeps: number[] = [];
    const text = "هذه جملة قصيرة. ".repeat(400);

    await sendMetaText(
      { to: "+21628287799", text, pauseMs: chunkPauseMs, messageId: "wamid.in" },
      {
        accessToken: "t",
        phoneNumberId: "123",
        apiVersion: "v21.0",
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      },
    );

    const payloads = fetchImpl.mock.calls.map((call) =>
      JSON.parse(String(((call as unknown[])[1] as RequestInit).body)),
    ) as Array<Record<string, unknown>>;
    const typing = payloads.filter((payload) => payload.status === "read");
    const texts = payloads.filter((payload) => payload.status !== "read");

    expect(texts.length).toBeGreaterThan(1);
    expect(typing).toHaveLength(texts.length - 1);
    expect(typing[0]).toEqual({
      messaging_product: "whatsapp",
      status: "read",
      message_id: "wamid.in",
      typing_indicator: { type: "text" },
    });
    expect(sleeps).toEqual(
      Array.from({ length: texts.length - 1 }, (_, index) => chunkPauseMs(index + 1)),
    );
  });

  it("never sends a typing indicator without an inbound id", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));

    await sendMetaText(
      { to: "+21628287799", text: "هذه جملة قصيرة. ".repeat(400), pauseMs: chunkPauseMs },
      {
        accessToken: "t",
        phoneNumberId: "123",
        apiVersion: "v21.0",
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleep: async () => {},
      },
    );

    const payloads = fetchImpl.mock.calls.map((call) =>
      JSON.parse(String(((call as unknown[])[1] as RequestInit).body)),
    ) as Array<Record<string, unknown>>;
    expect(payloads.every((payload) => payload.status !== "read")).toBe(true);
  });

  it("still accepts a constant pause", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const sleeps: number[] = [];

    await sendMetaText(
      { to: "+21628287799", text: "هذه جملة قصيرة. ".repeat(1_200), pauseMs: 500 },
      {
        accessToken: "t",
        phoneNumberId: "123",
        apiVersion: "v21.0",
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      },
    );

    expect(sleeps.length).toBeGreaterThan(1);
    expect(sleeps.every((pause) => pause === 500)).toBe(true);
  });

  it("never blocks the answer when the typing indicator fails", async () => {
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { status?: string };
      if (body.status === "read") return new Response("nope", { status: 400 });
      return new Response("{}", { status: 200 });
    });

    const ids = await sendMetaText(
      {
        to: "+21628287799",
        text: "هذه جملة قصيرة. ".repeat(400),
        pauseMs: chunkPauseMs,
        messageId: "wamid.in",
      },
      {
        accessToken: "t",
        phoneNumberId: "123",
        apiVersion: "v21.0",
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleep: async () => {},
      },
    );

    const bodies = fetchImpl.mock.calls.map((call) =>
      JSON.parse(String((call[1] as RequestInit).body)),
    ) as Array<Record<string, unknown>>;
    const texts = bodies.filter((body) => body.status !== "read");
    const typing = bodies.filter((body) => body.status === "read");

    // Every typing call was attempted, failed, and no text batch was lost.
    expect(typing).toHaveLength(texts.length - 1);
    expect(texts.length).toBeGreaterThan(1);
    expect(ids.length).toBeLessThanOrEqual(texts.length);
  });

  it("uploads media bytes and returns the media id", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ id: "media-9" }), { status: 200 }),
    );
    const id = await uploadMetaMedia(
      { bytes: new Uint8Array([1, 2]), mimeType: "image/jpeg" },
      {
        accessToken: "t",
        phoneNumberId: "123",
        apiVersion: "v21.0",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
    );

    expect(id).toBe("media-9");
    const [url, init] = fetchImpl.mock.calls[0] as unknown[];
    expect(String(url)).toBe("https://graph.facebook.com/v21.0/123/media");
    expect((init as RequestInit).method).toBe("POST");
    expect((init as RequestInit).body).toBeInstanceOf(FormData);
  });

  it("sends an image by media id", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await sendMetaImage(
      { to: "+21628287799", mediaId: "media-9", caption: "هاك الصورة" },
      {
        accessToken: "t",
        phoneNumberId: "123",
        apiVersion: "v21.0",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
    );
    const init = (fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "+21628287799",
      type: "image",
      image: { id: "media-9", caption: "هاك الصورة" },
    });
  });

  it("reacts to a message with one emoji", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await sendMetaReaction(
      { to: "+21628287799", messageId: "wamid.1", emoji: "🔍" },
      { accessToken: "t", phoneNumberId: "123", apiVersion: "v25.0", fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    const init = (fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "+21628287799",
      type: "reaction",
      reaction: { message_id: "wamid.1", emoji: "🔍" },
    });
  });

  it("marks a message as read", async () => {    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await markMetaMessageRead("wamid.1", {
      accessToken: "t",
      phoneNumberId: "123",
      apiVersion: "v21.0",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const init = (fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      messaging_product: "whatsapp",
      status: "read",
      message_id: "wamid.1",
    });
  });

  it("sends the read + typing indicator", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    await sendMetaTypingIndicator("wamid.1", {
      accessToken: "t",
      phoneNumberId: "123",
      apiVersion: "v25.0",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const init = (fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      messaging_product: "whatsapp",
      status: "read",
      message_id: "wamid.1",
      typing_indicator: { type: "text" },
    });
    expect(String((fetchImpl.mock.calls[0] as unknown[])[0])).toBe(
      "https://graph.facebook.com/v25.0/123/messages",
    );
  });

  it("throws on a Meta error", async () => {
    const fetchImpl = vi.fn(async () => new Response("bad", { status: 400 }));
    await expect(
      sendMetaText(
        { to: "+21628287799", text: "hi" },
        { accessToken: "t", phoneNumberId: "123", apiVersion: "v21.0", fetchImpl: fetchImpl as unknown as typeof fetch },
      ),
    ).rejects.toThrow(/400/);
  });

  it("returns the Meta message id when sending a template", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ messages: [{ id: "wamid.tpl" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const ids = await sendMetaTemplate(
      {
        to: "+21628287799",
        name: "sahbi_reminder",
        language: "ar",
        bodyParams: ["⏰ تذكير: قراءة كتاب"],
      },
      {
        accessToken: "t",
        phoneNumberId: "123",
        apiVersion: "v21.0",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
    );
    expect(ids).toEqual(["wamid.tpl"]);
  });
});

describe("Meta delivery statuses", () => {
  it("extracts sent/delivered/read/failed callbacks by wamid", () => {
    const statuses = parseMetaStatuses({
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  {
                    id: "wamid.1",
                    status: "delivered",
                    timestamp: "1790000000",
                    recipient_id: "21628287799",
                  },
                  {
                    id: "wamid.2",
                    status: "failed",
                    timestamp: "1790000001",
                    recipient_id: "21628287799",
                    errors: [
                      {
                        code: 131047,
                        title: "Re-engagement message",
                        message: "More than 24 hours have passed",
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(statuses).toHaveLength(2);
    expect(statuses[0]).toMatchObject({
      messageId: "wamid.1",
      status: "delivered",
      recipientPhone: "+21628287799",
      occurredAt: new Date(1_790_000_000_000),
      errorCode: null,
    });
    expect(statuses[1]).toMatchObject({
      messageId: "wamid.2",
      status: "failed",
      errorCode: 131047,
      errorTitle: "Re-engagement message",
      errorMessage: "More than 24 hours have passed",
    });
  });

  it("ignores malformed payloads and unknown statuses without throwing", () => {
    expect(parseMetaStatuses(null)).toEqual([]);
    expect(parseMetaStatuses({ entry: "nope" })).toEqual([]);
    expect(
      parseMetaStatuses({
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [
                    { id: "wamid.1", status: "unknown-status" },
                    { status: "read" },
                    {},
                  ],
                },
              },
            ],
          },
        ],
      }),
    ).toEqual([]);
  });

  it("flags texts that would split into more than one Service message", () => {
    expect(fitsSingleMetaMessage("جواب قصير")).toBe(true);
    expect(fitsSingleMetaMessage("ا".repeat(4096))).toBe(true);
    expect(fitsSingleMetaMessage("ا".repeat(4097))).toBe(false);
    expect(fitsSingleMetaMessage("ا".repeat(4097), 4096)).toBe(false);
  });
});
