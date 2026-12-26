import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  carriesPairingCode,
  extractInviteCode,
  handleMetaVerification,
  handleMetaWebhook,
  ONBOARDING_MESSAGE,
  reactionFor,
  WORKING_ACK_PHRASES,
  type WebhookDeps,
} from "@/whatsapp/webhook";
import { readBeforeTypingMs } from "@/whatsapp/rhythm";

describe("reaction hints", () => {
  it("reacts once, matching the intent, and stays quiet otherwise", () => {
    expect(reactionFor("ابحثلي على أسعار الكاميرات")).toBe("🔍");
    expect(reactionFor("هاي فاتورة الماء")).toBe("📄");
    expect(reactionFor("فكرني بعد ساعة")).toBe("⏰");
    expect(reactionFor("اربط Gmail")).toBe("🔗");
    expect(reactionFor("تم")).toBe("👍");
    expect(reactionFor("صباح الخير، شنوة الأخبار؟")).toBeNull();
  });

  it("nods to clear feelings with one emoji", () => {
    expect(reactionFor("برافو، يعطيك الصحة!")).toBe("🥰");
    expect(reactionFor("انت مزيان")).toBe("🥰");
    expect(reactionFor("ههههه")).toBe("😂");
    expect(reactionFor("غضبت برشا من الحكاية")).toBe("😤");
    expect(reactionFor("حزين برشا على اللي صار")).toBe("😟");
    expect(reactionFor("واااو، مفاجأة!")).toBe("😲");
    expect(reactionFor("ما فهمتش شنوة تحب")).toBe("🤔");
    // Ambiguous filler is not a clear feeling: no reaction.
    expect(reactionFor("فاش")).toBeNull();
  });
});

function signedRequest(body: string, secret = "app-secret"): Request {
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  return new Request("http://localhost/api/whatsapp/webhook", {
    method: "POST",
    headers: { "x-hub-signature-256": `sha256=${signature}`, "content-type": "application/json" },
    body,
  });
}

function payload(messageId: string, text: string, from = "21628287799"): string {
  return JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                { id: messageId, from, type: "text", text: { body: text }, timestamp: "1790000000" },
              ],
            },
          },
        ],
      },
    ],
  });
}

function audioPayload(messageId: string, from = "21628287799", mediaId = "media-1"): string {
  return JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: messageId,
                  from,
                  type: "audio",
                  audio: { id: mediaId, mime_type: "audio/ogg" },
                  timestamp: "1790000000",
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

function imagePayload(
  messageId: string,
  caption?: string,
  from = "21628287799",
  mediaId = "img-media-1",
): string {
  return JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: messageId,
                  from,
                  type: "image",
                  image: {
                    id: mediaId,
                    mime_type: "image/jpeg",
                    ...(caption ? { caption } : {}),
                  },
                  timestamp: "1790000000",
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

/** Several inbound text messages in ONE Meta payload (a typed burst). */
function multiPayload(items: Array<{ id: string; text: string }>): string {
  return JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              messages: items.map(({ id, text }) => ({
                id,
                from: "21628287799",
                type: "text",
                text: { body: text },
                timestamp: "1790000000",
              })),
            },
          },
        ],
      },
    ],
  });
}

function createDeps(overrides: Partial<WebhookDeps> = {}) {
  const claimed = new Set<string>();
  const perPhone = new Map<string, number>();
  const finished: Array<{ id: string; status: string }> = [];
  const brainCalls: Array<{
    phone: string;
    text: string;
    quotedText: string | null;
    messageId: string;
  }> = [];
  const sent: Array<{ to: string; text: string }> = [];
  const reads: string[] = [];
  const typingCalls: string[] = [];
  const voices: Array<{ to: string; bytes: Uint8Array; mimeType: string }> = [];

  const deps: WebhookDeps = {
    verifyToken: "verify",
    appSecret: "app-secret",
    inbound: {
      async claim(id, input) {
        if (claimed.has(id)) return false;
        claimed.add(id);
        perPhone.set(input.phone, (perPhone.get(input.phone) ?? 0) + 1);
        return true;
      },
      async finish(id, status) {
        finished.push({ id, status });
      },
      async countRecent(phone) {
        return perPhone.get(phone) ?? 0;
      },
    },
    brainReply: async (input) => {
      brainCalls.push(input);
      return "3aslema men Sahbi";
    },
    sender: {
      async send(message) {
        sent.push(message);
      },
      async sendVoice(message) {
        voices.push(message);
      },
      async markRead(id) {
        reads.push(id);
      },
      async typing(id) {
        typingCalls.push(id);
      },
    },
    // Human pause between read and typing: instant in tests.
    sleep: async () => {},
    ...overrides,
  };

  return { deps, claimed, finished, brainCalls, sent, voices, reads, typingCalls };
}

describe("Meta webhook core", () => {
  it("answers the subscription challenge only with the right token", () => {
    const ok = new Request("http://x/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=123");
    expect(handleMetaVerification(ok, "verify").status).toBe(200);

    const bad = new Request("http://x/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=123");
    expect(handleMetaVerification(bad, "verify").status).toBe(403);
  });

  it("answers an inbound text through the brain and sends its answer", async () => {
    const { deps, brainCalls, sent, finished } = createDeps();
    const response = await handleMetaWebhook(signedRequest(payload("wamid.1", "Ahla")), deps);

    expect(response.status).toBe(200);
    expect(brainCalls).toEqual([
      {
        phone: "+21628287799",
        text: "Ahla",
        quotedText: null,
        messageId: "wamid.1",
      },
    ]);
    expect(sent).toEqual([{ to: "+21628287799", text: "3aslema men Sahbi" }]);
    expect(finished).toEqual([{ id: "wa:wamid.1", status: "done" }]);
  });

  it("records Meta delivery status callbacks by wamid without replying", async () => {
    const recorded: Array<Array<{ messageId: string; status: string; code: number | null }>> = [];
    const { deps, brainCalls, sent } = createDeps({
      recordStatuses: async (statuses) => {
        recorded.push(
          statuses.map((status) => ({
            messageId: status.messageId,
            status: status.status,
            code: status.errorCode,
          })),
        );
      },
    });
    const body = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  {
                    id: "wamid.out1",
                    status: "delivered",
                    timestamp: "1790000000",
                    recipient_id: "21628287799",
                  },
                  {
                    id: "wamid.out2",
                    status: "failed",
                    timestamp: "1790000001",
                    recipient_id: "21628287799",
                    errors: [{ code: 131047, title: "Re-engagement message" }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    const response = await handleMetaWebhook(signedRequest(body), deps);

    expect(response.status).toBe(200);
    expect(recorded).toEqual([
      [
        { messageId: "wamid.out1", status: "delivered", code: null },
        { messageId: "wamid.out2", status: "failed", code: 131047 },
      ],
    ]);
    expect(brainCalls).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("keeps answering Meta when recording statuses fails", async () => {
    const { deps, brainCalls } = createDeps({
      recordStatuses: async () => {
        throw new Error("db down");
      },
    });
    const body = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  { id: "wamid.out3", status: "read", timestamp: "1790000002" },
                ],
              },
            },
          ],
        },
      ],
    });

    const response = await handleMetaWebhook(signedRequest(body), deps);
    expect(response.status).toBe(200);
    expect(brainCalls).toHaveLength(0);
  });

  it("shows the typing indicator after marking the message read", async () => {
    const { deps, reads, typingCalls } = createDeps();
    await handleMetaWebhook(signedRequest(payload("wamid.3", "Ahla")), deps);

    expect(reads).toEqual(["wamid.3"]);
    expect(typingCalls).toEqual(["wamid.3"]);
  });

  it("paces the typing indicator: read, short pause, then typing", async () => {
    const order: string[] = [];
    let pausedFor = 0;
    const { deps } = createDeps({
      sleep: async (ms) => {
        pausedFor = ms;
        order.push("pause");
      },
    });
    deps.sender.markRead = async () => {
      order.push("read");
    };
    deps.sender.typing = async () => {
      order.push("typing");
    };

    await handleMetaWebhook(signedRequest(payload("wamid.rhythm", "Ahla bik")), deps);

    expect(order.slice(0, 3)).toEqual(["read", "pause", "typing"]);
    expect(pausedFor).toBe(readBeforeTypingMs("Ahla bik"));
  });

  it("renews the typing indicator every 20s and clears it", async () => {
    const { deps, typingCalls } = createDeps();
    const ticks: Array<() => void> = [];
    let cleared = 0;
    let release: () => void = () => {};
    let signalReady: () => void = () => {};
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const intervalReady = new Promise<void>((resolve) => {
      signalReady = resolve;
    });

    deps.timers = {
      setInterval: (callback, ms) => {
        expect(ms).toBe(20_000);
        ticks.push(callback);
        signalReady();
        return 1;
      },
      clearInterval: () => {
        cleared += 1;
      },
    };
    deps.brainReply = async () => {
      await wait;
      return "ok";
    };
    let background: Promise<void> | null = null;
    deps.runInBackground = (work) => {
      background = work;
    };

    const response = await handleMetaWebhook(signedRequest(payload("wamid.5", "Ahla")), deps);
    expect(response.status).toBe(200);
    await intervalReady;
    expect(typingCalls).toEqual(["wamid.5"]);

    ticks[0]?.();
    expect(typingCalls).toEqual(["wamid.5", "wamid.5"]);

    release();
    await background;
    expect(cleared).toBe(1);
  });

  it("hands the work to runInBackground and answers Meta first", async () => {
    const { deps, brainCalls } = createDeps();
    let background: Promise<void> | null = null;
    deps.runInBackground = (work) => {
      background = work;
    };

    const response = await handleMetaWebhook(signedRequest(payload("wamid.4", "Ahla")), deps);
    expect(response.status).toBe(200);
    expect(background).not.toBeNull();

    await background;
    expect(brainCalls).toHaveLength(1);
  });

  it("detects ref and invite codes", () => {
    expect(carriesPairingCode("ref IF654C")).toBe(true);
    expect(carriesPairingCode("invite: SAHBI-8F81D1")).toBe(true);
    expect(carriesPairingCode("SAHBI-8F81D1")).toBe(true);
    expect(carriesPairingCode("invite: WA.ME-REF-ABCD1234")).toBe(true);
    expect(carriesPairingCode("bonjour, ça va ?")).toBe(false);
  });

  it("extracts the father code and the conversion ref separately", () => {
    // SAHBI-XXXXXX: father code (activation + invitation).
    expect(extractInviteCode("SAHBI-E4DAF7")).toBe("SAHBI-E4DAF7");
    expect(extractInviteCode("sahbi e4daf7")).toBe("SAHBI-E4DAF7");
    expect(extractInviteCode("invite: SAHBI-d5b96d")).toBe("SAHBI-D5B96D");
    expect(extractInviteCode("SAHBI-E4DAF7X")).toBeNull();
    expect(extractInviteCode("XSAHBI-E4DAF7")).toBeNull();
    expect(extractInviteCode("bonjour, ça va ?")).toBeNull();
    // WA.ME-REF: conversion ref (6 chars) or legacy 8-char form, canonical.
    expect(extractInviteCode("WA.ME-REF-ABCD12")).toBe("WA.ME-REF-ABCD12");
    expect(extractInviteCode("WA.ME-REF-ABCD1234")).toBe("WA.ME-REF-ABCD1234");
    expect(extractInviteCode("code: wa.me.ref.abcd1234")).toBe("WA.ME-REF-ABCD1234");
    expect(
      extractInviteCode("Salut Sahbi ! Je suis Omar Karray. Mon code d’invitation : WA.ME-REF-ABCD1234"),
    ).toBe("WA.ME-REF-ABCD1234");
    // Both in one message: the father code wins.
    expect(extractInviteCode("SAHBI-E4DAF7 WA.ME-REF-ABCD1234")).toBe("SAHBI-E4DAF7");
  });

  it("sends onboarding to an unlinked number without a code", async () => {
    const { deps, brainCalls, sent, finished } = createDeps({
      identity: { isLinked: async () => false },
    });
    await handleMetaWebhook(signedRequest(payload("wamid.6", "Ahla")), deps);

    expect(brainCalls).toHaveLength(0);
    expect(sent).toEqual([{ to: "+21628287799", text: ONBOARDING_MESSAGE }]);
    expect(finished).toEqual([{ id: "wa:wamid.6", status: "done" }]);
  });

  it("sends the onboarding prompt at most twice per number", async () => {
    const { deps, sent, brainCalls } = createDeps({
      identity: { isLinked: async () => false },
    });
    for (const id of ["wamid.a", "wamid.b", "wamid.c"]) {
      await handleMetaWebhook(signedRequest(payload(id, "kifeh")), deps);
    }
    expect(sent).toHaveLength(2);
    expect(brainCalls).toHaveLength(0);
  });

  it("answers an unlinked number that brings a ref or invite", async () => {
    const withRef = createDeps({ identity: { isLinked: async () => false } });
    await handleMetaWebhook(
      signedRequest(payload("wamid.7", "Ahla ya Sahbi ! ref ABC123")),
      withRef.deps,
    );
    expect(withRef.brainCalls).toHaveLength(1);

    const withInvite = createDeps({ identity: { isLinked: async () => false } });
    await handleMetaWebhook(
      signedRequest(payload("wamid.8", "invite: SAHBI-8F81D1")),
      withInvite.deps,
    );
    expect(withInvite.brainCalls).toHaveLength(1);
  });

  it("answers a linked number with plain text", async () => {
    const { deps, brainCalls } = createDeps({ identity: { isLinked: async () => true } });
    await handleMetaWebhook(signedRequest(payload("wamid.9", "Ahla")), deps);
    expect(brainCalls).toHaveLength(1);
  });

  it("transcribes a voice note before handing it to the brain", async () => {
    const downloads: Array<{ mediaId: string; mimeType: string }> = [];
    const { deps, brainCalls } = createDeps({
      identity: { isLinked: async () => true },
      media: {
        async download(input) {
          downloads.push(input);
          return { bytes: new Uint8Array([1, 2]), mimeType: "audio/ogg" };
        },
        async transcribe() {
          return "salam 3aslema";
        },
      },
    });

    await handleMetaWebhook(signedRequest(audioPayload("wamid.v1")), deps);

    expect(downloads).toEqual([{ mediaId: "media-1", mimeType: "audio/ogg" }]);
    expect(brainCalls[0]?.text).toBe("[تفريغ صوتي] salam 3aslema");
  });

  it("hands the voice transcript to the brain like typed text", async () => {
    const brainReply = vi.fn(async () => "✅ باهي، باش نفكرك");
    const { deps, brainCalls, sent } = createDeps({
      identity: { isLinked: async () => true },
      media: {
        async download() {
          return { bytes: new Uint8Array([1]), mimeType: "audio/ogg" };
        },
        async transcribe() {
          return "فكرني بعد 5 دقائق";
        },
      },
      brainReply,
    });

    await handleMetaWebhook(signedRequest(audioPayload("wamid.v4")), deps);

    expect(brainReply).toHaveBeenCalledWith({
      phone: "+21628287799",
      text: "[تفريغ صوتي] فكرني بعد 5 دقائق",
      quotedText: null,
      messageId: "wamid.v4",
    });
    expect(brainCalls).toHaveLength(0);
    expect(sent).toEqual([{ to: "+21628287799", text: "✅ باهي، باش نفكرك" }]);
  });

  it("sends a generated image instead of a text reply", async () => {
    const images: Array<{ to: string; mimeType: string; caption: string }> = [];
    const { deps, brainCalls, sent } = createDeps({
      imageReply: async () => ({
        kind: "image",
        bytes: new Uint8Array([1]),
        mimeType: "image/jpeg",
        caption: "هاك الصورة",
      }),
    });
    deps.sender.sendImage = async (input) => {
      images.push({ to: input.to, mimeType: input.mimeType, caption: input.caption });
    };

    await handleMetaWebhook(signedRequest(payload("wamid.img1", "اصنع لي صورة قطة")), deps);

    expect(images).toEqual([
      { to: "+21628287799", mimeType: "image/jpeg", caption: "هاك الصورة" },
    ]);
    expect(sent).toHaveLength(0);
    expect(brainCalls).toHaveLength(0);
  });

  it("answers an image request without a description as text", async () => {
    const { deps, sent } = createDeps({
      imageReply: async () => ({ kind: "text", text: "شنوة تحب نرسملك؟" }),
    });

    await handleMetaWebhook(signedRequest(payload("wamid.img2", "اصنع صورة")), deps);

    expect(sent).toEqual([{ to: "+21628287799", text: "شنوة تحب نرسملك؟" }]);
  });

  it("edits an image sent with a caption without calling vision analysis", async () => {
    const images: Array<{ to: string; caption: string }> = [];
    const recorded: Array<{ content: string; role: string }> = [];
    const analyze = vi.fn(async () => "should not be called");
    const imageReply = vi.fn(async () => ({
      kind: "image" as const,
      bytes: new Uint8Array([5]),
      mimeType: "image/png",
      caption: "هاك الصورة 😎 (−1 نقطة)",
    }));
    const { deps, sent, finished, brainCalls } = createDeps({
      identity: { isLinked: async () => true },
      media: {
        async download() {
          return { bytes: new Uint8Array([7, 8]), mimeType: "image/jpeg" };
        },
        async transcribe() {
          return "";
        },
        analyze,
      },
      imageReply,
      recordMessage: async (input) => {
        recorded.push({ content: input.content, role: input.role });
      },
    });
    deps.sender.sendImage = async (input) => {
      images.push({ to: input.to, caption: input.caption });
    };

    await handleMetaWebhook(
      signedRequest(imagePayload("wamid.edit1", "حوّلها إلى رسمة مائية")),
      deps,
    );

    expect(imageReply).toHaveBeenCalledWith({
      phone: "+21628287799",
      text: "حوّلها إلى رسمة مائية",
      image: { bytes: expect.any(Uint8Array), mimeType: "image/jpeg" },
    });
    expect(analyze).not.toHaveBeenCalled();
    expect(images).toEqual([{ to: "+21628287799", caption: "هاك الصورة 😎 (−1 نقطة)" }]);
    expect(sent).toHaveLength(0);
    expect(brainCalls).toHaveLength(0);
    expect(recorded).toContainEqual({
      role: "user",
      content: "[image] حوّلها إلى رسمة مائية",
    });
    expect(finished).toEqual([{ id: "wa:wamid.edit1", status: "done" }]);
  });

  it("reads an image as a message when the caption is not an edit request", async () => {
    const analyze = vi.fn(async (input: { caption?: string }) => `تحليل الصورة (${input.caption})`);
    const imageReply = vi.fn(async () => null);
    const brainReply = vi.fn(async () => "جاوبت على الصورة");
    const { deps, sent } = createDeps({
      identity: { isLinked: async () => true },
      media: {
        async download() {
          return { bytes: new Uint8Array([1]), mimeType: "image/jpeg" };
        },
        async transcribe() {
          return "";
        },
        analyze,
      },
      imageReply,
      brainReply,
    });

    await handleMetaWebhook(
      signedRequest(imagePayload("wamid.imgmsg1", "شنوة هاذي؟")),
      deps,
    );

    expect(imageReply).toHaveBeenNthCalledWith(1, {
      phone: "+21628287799",
      text: "شنوة هاذي؟",
      image: { bytes: expect.any(Uint8Array), mimeType: "image/jpeg" },
    });
    expect(analyze).toHaveBeenCalledWith(
      expect.objectContaining({ caption: "شنوة هاذي؟", mimeType: "image/jpeg" }),
    );
    expect(brainReply).toHaveBeenCalledWith({
      phone: "+21628287799",
      text: "[file] تحليل الصورة (شنوة هاذي؟)",
      quotedText: null,
      messageId: "wamid.imgmsg1",
    });
    expect(sent).toEqual([{ to: "+21628287799", text: "جاوبت على الصورة" }]);
  });

  it("reassures the user when image generation takes long, then sends the image", async () => {
    const holder: { ack: (() => void) | null } = { ack: null };
    let release: (reply: Awaited<ReturnType<NonNullable<WebhookDeps["imageReply"]>>>) => void =
      () => {};
    const images: string[] = [];
    const { deps, sent } = createDeps({
      timers: {
        setInterval: () => 1,
        clearInterval: () => {},
        setTimeout: (callback) => {
          holder.ack = callback;
          return 2;
        },
        clearTimeout: () => {},
      },
      imageReply: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    deps.sender.sendImage = async (input) => {
      images.push(input.caption);
    };

    const pending = handleMetaWebhook(
      signedRequest(payload("wamid.slowimg", "اصنع لي صورة قطة")),
      deps,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(holder.ack).not.toBeNull();
    holder.ack?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    release({
      kind: "image",
      bytes: new Uint8Array([1]),
      mimeType: "image/jpeg",
      caption: "هاك الصورة 😎 (−1 نقطة)",
    });
    await pending;

    expect(sent).toHaveLength(1);
    expect(WORKING_ACK_PHRASES as readonly string[]).toContain(sent[0]?.text);
    expect(images).toEqual(["هاك الصورة 😎 (−1 نقطة)"]);
  });

  it("apologizes when transcription fails", async () => {
    const { deps, brainCalls, sent, finished } = createDeps({
      identity: { isLinked: async () => true },
      media: {
        async download() {
          return { bytes: new Uint8Array(), mimeType: "audio/ogg" };
        },
        async transcribe() {
          throw new Error("stt down");
        },
      },
    });

    await handleMetaWebhook(signedRequest(audioPayload("wamid.v2")), deps);

    expect(brainCalls).toHaveLength(0);
    expect(sent[0]?.text).toContain("الفويس");
    expect(finished).toEqual([{ id: "wa:wamid.v2", status: "failed" }]);
  });

  it("sends onboarding for an unlinked voice note without transcribing", async () => {
    let mediaCalled = false;
    const { deps, sent } = createDeps({
      identity: { isLinked: async () => false },
      media: {
        async download() {
          mediaCalled = true;
          return { bytes: new Uint8Array(), mimeType: "audio/ogg" };
        },
        async transcribe() {
          mediaCalled = true;
          return "";
        },
      },
    });

    await handleMetaWebhook(signedRequest(audioPayload("wamid.v3")), deps);

    expect(mediaCalled).toBe(false);
    expect(sent[0]?.text).toBe(ONBOARDING_MESSAGE);
  });

  it("keeps the sender's own country code", async () => {
    const { deps, brainCalls } = createDeps();
    await handleMetaWebhook(signedRequest(payload("wamid.us", "Hello", "16315551181")), deps);
    expect(brainCalls[0]?.phone).toBe("+16315551181");
    expect(brainCalls[0]?.phone).not.toContain("+21616315551181");
  });

  it("does not process the same message twice", async () => {
    const { deps, brainCalls } = createDeps();
    const body = payload("wamid.1", "Ahla");

    await handleMetaWebhook(signedRequest(body), deps);
    await handleMetaWebhook(signedRequest(body), deps);

    expect(brainCalls).toHaveLength(1);
  });

  it("rejects a bad signature before claiming the message", async () => {
    const { deps, brainCalls, claimed } = createDeps();
    const request = new Request("http://x/api/whatsapp/webhook", {
      method: "POST",
      headers: { "x-hub-signature-256": "sha256=deadbeef" },
      body: payload("wamid.1", "Ahla"),
    });

    const response = await handleMetaWebhook(request, deps);
    expect(response.status).toBe(401);
    expect(claimed.size).toBe(0);
    expect(brainCalls).toHaveLength(0);
  });

  it("marks a failed brain call and still answers Meta 200", async () => {
    const { deps, finished, sent } = createDeps({
      brainReply: async () => {
        throw new Error("brain down");
      },
    });

    const response = await handleMetaWebhook(signedRequest(payload("wamid.2", "Ahla")), deps);
    expect(response.status).toBe(200);
    expect(finished).toEqual([{ id: "wa:wamid.2", status: "failed" }]);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("Samahni");
  });

  it("passes the quoted text to the brain", async () => {
    const quotedText = vi.fn(async () => "Samahni, Sahbi ma yejawbech tawwa chweya.");
    const recordMessage = vi.fn(async () => {});
    const { deps, brainCalls } = createDeps({ quotedText, recordMessage });

    const quotedPayload = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: "wamid.reply1",
                    from: "21628287799",
                    type: "text",
                    text: { body: "هذا شنو" },
                    context: { id: "wamid.orig", from: "21628287799" },
                    timestamp: "1790000000",
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const response = await handleMetaWebhook(signedRequest(quotedPayload), deps);
    expect(response.status).toBe(200);
    expect(quotedText).toHaveBeenCalledWith("wamid.orig");
    expect(brainCalls[0]?.text).toBe("هذا شنو");
    expect(brainCalls[0]?.quotedText).toBe("Samahni, Sahbi ma yejawbech tawwa chweya.");
    expect(recordMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("Samahni, Sahbi ma yejawbech tawwa chweya."),
      }),
    );
  });

  it("merges a message burst: the older turn is skipped when a newer one exists", async () => {
    const brainReply = vi.fn(async () => "ما لازمش يخدم");
    const newerInbound = vi.fn(async () => true);
    const { deps, sent, finished } = createDeps({
      brainReply,
      newerInbound,
      timers: {
        setInterval: () => 1,
        clearInterval() {},
        setTimeout: (callback) => {
          callback();
          return 1;
        },
        clearTimeout() {},
      },
    });

    await handleMetaWebhook(signedRequest(payload("wamid.burst.1", "واحد")), deps);

    expect(newerInbound).toHaveBeenCalledWith({
      phone: "+21628287799",
      messageId: "wamid.burst.1",
    });
    expect(brainReply).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
    expect(finished).toEqual([{ id: "wa:wamid.burst.1", status: "done" }]);
  });

  it("drops the answer when a newer message arrived during generation", async () => {
    const brainReply = vi.fn(async () => "جواب قديم");
    let lookups = 0;
    const newerInbound = vi.fn(async () => {
      lookups += 1;
      // Pre-check (after the debounce) sees nothing; the delivery check sees
      // the follow-up that landed while the brain was working.
      return lookups > 1;
    });
    const { deps, sent, finished } = createDeps({
      brainReply,
      newerInbound,
      timers: {
        setInterval: () => 1,
        clearInterval() {},
        setTimeout: (callback) => {
          callback();
          return 1;
        },
        clearTimeout() {},
      },
    });

    await handleMetaWebhook(signedRequest(payload("wamid.race.1", "اعمللي صفحة")), deps);

    expect(brainReply).toHaveBeenCalledTimes(1);
    expect(newerInbound).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(0);
    expect(finished).toEqual([{ id: "wa:wamid.race.1", status: "done" }]);
  });

  it("still answers when the delivery-time lookup fails", async () => {
    const brainReply = vi.fn(async () => "أهلا");
    const newerInbound = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error("db down"));
    const { deps, sent } = createDeps({
      brainReply,
      newerInbound,
      timers: {
        setInterval: () => 1,
        clearInterval() {},
        setTimeout: (callback) => {
          callback();
          return 1;
        },
        clearTimeout() {},
      },
    });

    await handleMetaWebhook(signedRequest(payload("wamid.race.2", "أهلا")), deps);

    expect(sent).toEqual([{ to: "+21628287799", text: "أهلا" }]);
  });

  it("answers through the brain when no newer message arrived during the debounce", async () => {
    const brainReply = vi.fn(async () => "أهلا بيك");
    const { deps, sent } = createDeps({
      brainReply,
      newerInbound: async () => false,
      timers: {
        setInterval: () => 1,
        clearInterval() {},
        setTimeout: (callback) => {
          callback();
          return 1;
        },
        clearTimeout() {},
      },
    });

    await handleMetaWebhook(signedRequest(payload("wamid.burst.2", "أهلا")), deps);

    expect(brainReply).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([{ to: "+21628287799", text: "أهلا بيك" }]);
  });

  it("hands the inbound message id to the sender for inter-batch typing", async () => {
    const brainReply = vi.fn(async () => "جواب");
    const contexts: Array<{ messageId?: string } | undefined> = [];
    const { deps } = createDeps({ brainReply });
    deps.sender.send = async (_message, context) => {
      contexts.push(context);
    };

    await handleMetaWebhook(signedRequest(payload("wamid.ctx.1", "سلام")), deps);

    expect(brainReply).toHaveBeenCalledTimes(1);
    expect(contexts).toEqual([{ messageId: "wamid.ctx.1" }]);
  });

  it("lets the last message of a burst answer for all of them", async () => {
    const brainReply = vi.fn(async () => "جواب واحد");
    const { deps, sent, finished } = createDeps({ brainReply });

    await handleMetaWebhook(
      signedRequest(
        multiPayload([
          { id: "wamid.burst.a", text: "نحب" },
          { id: "wamid.burst.b", text: "ميزانية" },
          { id: "wamid.burst.c", text: "للشهر هذا" },
        ]),
      ),
      deps,
    );

    expect(brainReply).toHaveBeenCalledTimes(1);
    const call = (brainReply.mock.calls as unknown as Array<[{ text: string }]>)[0]?.[0];
    expect(call?.text).toBe("للشهر هذا");
    expect(sent).toEqual([{ to: "+21628287799", text: "جواب واحد" }]);
    expect(finished).toEqual([
      { id: "wa:wamid.burst.a", status: "done" },
      { id: "wa:wamid.burst.b", status: "done" },
      { id: "wa:wamid.burst.c", status: "done" },
    ]);
  });

  it("reacts once with a matching emoji, and never blocks on a failed reaction", async () => {
    const reacted: Array<{ messageId: string; emoji: string }> = [];
    const first = createDeps();
    first.deps.sender.react = async ({ messageId, emoji }) => {
      reacted.push({ messageId, emoji });
    };

    await handleMetaWebhook(
      signedRequest(payload("wamid.react.1", "يعطيك الصحة، برافو!")),
      first.deps,
    );

    expect(reacted).toEqual([{ messageId: "wamid.react.1", emoji: "🥰" }]);
    expect(first.sent).toHaveLength(1);

    const second = createDeps();
    second.deps.sender.react = async () => {
      throw new Error("reaction refused");
    };
    await handleMetaWebhook(signedRequest(payload("wamid.react.2", "ههههه")), second.deps);
    expect(second.sent).toHaveLength(1);
  });

  it("skips reactions when they are disabled", async () => {
    const react = vi.fn(async () => {});
    const { deps } = createDeps({ reactions: false });
    deps.sender.react = react;

    await handleMetaWebhook(signedRequest(payload("wamid.react.off", "برافو!")), deps);

    expect(react).not.toHaveBeenCalled();
  });

  it("replies through the brain", async () => {
    const brainReply = vi.fn(async () => "Ahla bik !");
    const { deps, sent, finished } = createDeps({ brainReply });
    const response = await handleMetaWebhook(signedRequest(payload("wamid.5", "salem")), deps);
    expect(response.status).toBe(200);
    expect(brainReply).toHaveBeenCalledWith({
      phone: "+21628287799",
      text: "salem",
      quotedText: null,
      messageId: "wamid.5",
    });
    expect(sent).toEqual([{ to: "+21628287799", text: "Ahla bik !" }]);
    expect(finished).toEqual([{ id: "wa:wamid.5", status: "done" }]);
  });

  it("finishes quietly when the brain returns nothing", async () => {
    const brainReply = vi.fn(async () => null);
    const { deps, sent, finished } = createDeps({ brainReply });

    await handleMetaWebhook(signedRequest(payload("wamid.6", "salem")), deps);
    expect(sent).toHaveLength(0);
    expect(finished).toEqual([{ id: "wa:wamid.6", status: "done" }]);
  });

  it("finishes quietly when no brain is wired", async () => {
    const { deps, sent, finished } = createDeps({ brainReply: undefined });

    await handleMetaWebhook(signedRequest(payload("wamid.nobrain", "salem")), deps);

    expect(sent).toHaveLength(0);
    expect(finished).toEqual([{ id: "wa:wamid.nobrain", status: "done" }]);
  });

  it("answers invite-shaped messages deterministically without the brain", async () => {
    const resolve = vi.fn(async () => "✅ Accepté !");
    const { deps, brainCalls, sent, finished } = createDeps({
      invites: { resolve },
    });

    const response = await handleMetaWebhook(
      signedRequest(payload("wamid.3", "invite: SAHBI-D5B96D")),
      deps,
    );
    expect(response.status).toBe(200);
    expect(resolve).toHaveBeenCalledWith({ phone: "+21628287799", code: "SAHBI-D5B96D" });
    expect(brainCalls).toHaveLength(0);
    expect(sent).toEqual([{ to: "+21628287799", text: "✅ Accepté !" }]);
    expect(finished).toEqual([{ id: "wa:wamid.3", status: "done" }]);
  });

  it("resolves the pre-filled /inviter and /compte messages deterministically", async () => {
    const resolve = vi.fn(async () => "OK");
    const { deps, brainCalls, sent } = createDeps({ invites: { resolve } });

    for (const [id, text] of [
      [
        "wamid.fr",
        "Salut Sahbi ! Je suis Omar Karray. Mon code d’invitation : SAHBI-E4DAF7",
      ],
      [
        "wamid.ar",
        "أهلا Sahbi! أنا Omar Karray. كود الدعوة متاعي: SAHBI-E4DAF7",
      ],
      ["wamid.cpt", "Ahla ya Sahbi ! invite: SAHBI-CA809E"],
    ] as const) {
      await handleMetaWebhook(signedRequest(payload(id, text)), deps);
    }

    expect(resolve).toHaveBeenCalledTimes(3);
    expect(resolve).toHaveBeenNthCalledWith(1, {
      phone: "+21628287799",
      code: "SAHBI-E4DAF7",
    });
    expect(resolve).toHaveBeenNthCalledWith(2, {
      phone: "+21628287799",
      code: "SAHBI-E4DAF7",
    });
    expect(resolve).toHaveBeenNthCalledWith(3, {
      phone: "+21628287799",
      code: "SAHBI-CA809E",
    });
    expect(brainCalls).toHaveLength(0);
    expect(sent).toHaveLength(3);
  });

  it("returns 400 on malformed JSON with a valid signature", async () => {
    const { deps } = createDeps();
    const response = await handleMetaWebhook(signedRequest("not-json"), deps);
    expect(response.status).toBe(400);
  });

  it("answers an unavailable attachment without asking the model to guess", async () => {
    const brainReply = vi.fn(async () => "محتوى مخترع");
    const recordMessage = vi.fn(async () => {});
    const { deps, sent, finished } = createDeps({ brainReply, recordMessage });

    await handleMetaWebhook(
      signedRequest(payload("wamid.omit1", "<document omis>")),
      deps,
    );

    expect(brainReply).not.toHaveBeenCalled();
    expect(sent[0]?.text).toContain("ما وصلنيش");
    expect(recordMessage).toHaveBeenCalledWith(
      expect.objectContaining({ content: "[وسيط غير متاح]", role: "user" }),
    );
    expect(finished).toEqual([{ id: "wa:wamid.omit1", status: "done" }]);
  });

  it("keeps real text and warns the brain when the attachment is missing", async () => {
    const brainReply = vi.fn(async () => "وصلني النص");
    const { deps } = createDeps({ brainReply });

    await handleMetaWebhook(
      signedRequest(payload("wamid.omit2", "bonjour <image omise>")),
      deps,
    );

    expect(brainReply).toHaveBeenCalledTimes(1);
    const firstCall = (brainReply.mock.calls as unknown as Array<[{ text?: string }]>)[0]?.[0];
    const text = firstCall?.text ?? "";
    expect(text).toContain("bonjour");
    expect(text).not.toContain("omise");
    expect(text).toContain("ما وصلش مقروء");
  });

  it("asks for a resend when a voice note never arrived", async () => {
    const brainReply = vi.fn(async () => "محتوى مخترع");
    const { deps, sent } = createDeps({ brainReply });

    await handleMetaWebhook(
      signedRequest(payload("wamid.omit3", "<message vocal omis>")),
      deps,
    );

    expect(brainReply).not.toHaveBeenCalled();
    expect(sent[0]?.text).toContain("ما وصلنيش");
  });

  it("still answers when the conversation log write fails", async () => {
    const brainReply = vi.fn(async () => "جاوبت رغم مشكل السياق");
    const recordMessage = vi.fn(async () => {
      throw new Error("db down");
    });
    const { deps, sent } = createDeps({ brainReply, recordMessage });

    await handleMetaWebhook(signedRequest(payload("wamid.ctx1", "salem")), deps);

    expect(brainReply).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([
      { to: "+21628287799", text: "جاوبت رغم مشكل السياق" },
    ]);
  });

  it("passes a Tunisian confirmation to the brain untouched", async () => {
    const brainReply = vi.fn(async () => "✅ تنفّذت");
    const { deps, sent } = createDeps({ brainReply });

    await handleMetaWebhook(signedRequest(payload("wamid.conf1", "بعثو")), deps);

    expect(brainReply).toHaveBeenCalledWith(
      expect.objectContaining({ text: "بعثو" }),
    );
    expect(sent[0]?.text).toBe("✅ تنفّذت");
  });
});

describe("on-demand voice replies", () => {
  const answer = "باهي، نمشي توة ونكلمك بعد.";

  it("speaks the answer when the person asked for voice explicitly", async () => {
    const voiceReply = vi.fn(async () => ({
      clips: [
        { bytes: new Uint8Array([1, 2, 3]), mimeType: "audio/mpeg" },
        { bytes: new Uint8Array([4, 5]), mimeType: "audio/mpeg" },
      ],
    }));
    const recordVoiceReply = vi.fn(async () => {});
    const brainReply = vi.fn(async () => answer);
    const { deps, sent, voices, finished } = createDeps({
      brainReply,
      voiceReply,
      recordVoiceReply,
    });

    await handleMetaWebhook(
      signedRequest(payload("wamid.voice1", "أجبني بصوتك")),
      deps,
    );

    expect(voiceReply).toHaveBeenCalledWith({
      phone: "+21628287799",
      text: answer,
      sourceText: "أجبني بصوتك",
    });
    expect(voices.map((voice) => voice.mimeType)).toEqual(["audio/mpeg", "audio/mpeg"]);
    // The audio replaces the text answer, but the turn is logged either way.
    expect(sent).toHaveLength(0);
    expect(recordVoiceReply).toHaveBeenCalledWith({
      phone: "+21628287799",
      text: answer,
    });
    expect(finished).toEqual([{ id: "wa:wamid.voice1", status: "done" }]);
  });

  it("keeps the text answer when voice is not requested", async () => {
    const voiceReply = vi.fn(async () => null);
    const brainReply = vi.fn(async () => answer);
    const { deps, sent, voices } = createDeps({ brainReply, voiceReply });

    await handleMetaWebhook(signedRequest(payload("wamid.voice2", "شنوة نعمل توة؟")), deps);

    expect(voiceReply).toHaveBeenCalledWith({
      phone: "+21628287799",
      text: answer,
      sourceText: "شنوة نعمل توة؟",
    });
    expect(voices).toHaveLength(0);
    expect(sent).toEqual([{ to: "+21628287799", text: answer }]);
  });

  it("explains the missing voice and still sends the answer as text", async () => {
    const notice = "الصوت موش متوفّر توّة، نجاوبك كتابة.";
    const brainReply = vi.fn(async () => answer);
    const { deps, sent, voices } = createDeps({
      brainReply,
      voiceReply: async () => ({ notice }),
    });

    await handleMetaWebhook(
      signedRequest(payload("wamid.voice3", "جاوبني بصوتك")),
      deps,
    );

    expect(voices).toHaveLength(0);
    expect(sent).toEqual([{ to: "+21628287799", text: `${answer}\n\n${notice}` }]);
  });

  it("never loses the answer when synthesis throws", async () => {
    const brainReply = vi.fn(async () => answer);
    const { deps, sent, finished } = createDeps({
      brainReply,
      voiceReply: async () => {
        throw new Error("tts down");
      },
    });

    await handleMetaWebhook(
      signedRequest(payload("wamid.voice4", "أجبني بصوتك")),
      deps,
    );

    expect(sent).toEqual([{ to: "+21628287799", text: answer }]);
    expect(finished).toEqual([{ id: "wa:wamid.voice4", status: "done" }]);
  });

  it("falls back to text when the audio upload fails", async () => {
    const brainReply = vi.fn(async () => answer);
    const { deps, sent } = createDeps({
      brainReply,
      voiceReply: async () => ({
        clips: [{ bytes: new Uint8Array([9]), mimeType: "audio/mpeg" }],
      }),
    });
    deps.sender.sendVoice = async () => {
      throw new Error("upload failed");
    };

    await handleMetaWebhook(
      signedRequest(payload("wamid.voice5", "أجبني بصوتك")),
      deps,
    );

    expect(sent).toEqual([{ to: "+21628287799", text: answer }]);
  });

  it("skips voice entirely when the sender cannot deliver audio", async () => {
    const voiceReply = vi.fn(async () => ({
      clips: [{ bytes: new Uint8Array([1]), mimeType: "audio/mpeg" }],
    }));
    const brainReply = vi.fn(async () => answer);
    const { deps, sent, voices } = createDeps({ brainReply, voiceReply });
    deps.sender.sendVoice = undefined;

    await handleMetaWebhook(
      signedRequest(payload("wamid.voice6", "أجبني بصوتك")),
      deps,
    );

    expect(voiceReply).not.toHaveBeenCalled();
    expect(voices).toHaveLength(0);
    expect(sent).toEqual([{ to: "+21628287799", text: answer }]);
  });
});
