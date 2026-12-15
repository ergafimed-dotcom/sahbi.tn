import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  carriesPairingCode,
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
  const agentCalls: Array<{ text: string; clientMessageId: string }> = [];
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
    agent: {
      async sendToAgent(input) {
        agentCalls.push(input);
        return "3aslema men Sahbi";
      },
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

  return { deps, claimed, finished, agentCalls, sent, voices, reads, typingCalls };
}

describe("Meta webhook core", () => {
  it("answers the subscription challenge only with the right token", () => {
    const ok = new Request("http://x/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=123");
    expect(handleMetaVerification(ok, "verify").status).toBe(200);

    const bad = new Request("http://x/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=123");
    expect(handleMetaVerification(bad, "verify").status).toBe(403);
  });

  it("forwards an inbound text to the agent and sends its answer", async () => {
    const { deps, agentCalls, sent, finished } = createDeps();
    const response = await handleMetaWebhook(signedRequest(payload("wamid.1", "Ahla")), deps);

    expect(response.status).toBe(200);
    expect(agentCalls).toHaveLength(1);
    expect(agentCalls[0]?.text).toContain("+21628287799");
    expect(agentCalls[0]?.text).toContain("wamid.1");
    expect(agentCalls[0]?.text).toContain("Ahla");
    expect(sent).toEqual([{ to: "+21628287799", text: "3aslema men Sahbi" }]);
    expect(finished).toEqual([{ id: "wa:wamid.1", status: "done" }]);
  });

  it("injects only this sender's recent context and forbids account-summary repetition", async () => {
    const { deps, agentCalls } = createDeps({
      userContext: async () => "user: salem\nassistant: Ahla bik !",
    });

    const response = await handleMetaWebhook(signedRequest(payload("wamid.5", "fash kenna nehkiw?")), deps);
    expect(response.status).toBe(200);
    expect(agentCalls[0]?.text).toContain("user: salem");
    expect(agentCalls[0]?.text).toContain("assistant: Ahla bik !");
    expect(agentCalls[0]?.text).toContain("Ne mentionne jamais le solde");
    expect(agentCalls[0]?.text).toContain("fash kenna nehkiw?");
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
    deps.agent = {
      sendToAgent: async () => {
        await wait;
        return "ok";
      },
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

  it("reassures the user when the agent takes long, then delivers the answer", async () => {
    const holder: { ack: (() => void) | null } = { ack: null };
    let release: (value: string) => void = () => {};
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
    });
    deps.agent = {
      sendToAgent: () =>
        new Promise<string>((resolve) => {
          release = resolve;
        }),
    };
    let background: Promise<void> | null = null;
    deps.runInBackground = (work) => {
      background = work;
    };

    await handleMetaWebhook(signedRequest(payload("wamid.slow", "صمم لي بوستر")), deps);
    // Let the background work reach the agent call (it awaits a few microtasks first).
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(holder.ack).not.toBeNull();
    holder.ack?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    release("النتيجة");
    await background;

    expect(sent).toHaveLength(2);
    expect(WORKING_ACK_PHRASES as readonly string[]).toContain(sent[0]?.text);
    expect(sent[1]?.text).toBe("النتيجة");
  });

  it("hands the work to runInBackground and answers Meta first", async () => {
    const { deps, agentCalls } = createDeps();
    let background: Promise<void> | null = null;
    deps.runInBackground = (work) => {
      background = work;
    };

    const response = await handleMetaWebhook(signedRequest(payload("wamid.4", "Ahla")), deps);
    expect(response.status).toBe(200);
    expect(background).not.toBeNull();

    await background;
    expect(agentCalls).toHaveLength(1);
  });

  it("detects ref and invite codes", () => {
    expect(carriesPairingCode("ref IF654C")).toBe(true);
    expect(carriesPairingCode("invite: SAHBI-8F81D1")).toBe(true);
    expect(carriesPairingCode("SAHBI-8F81D1")).toBe(true);
    expect(carriesPairingCode("bonjour, ça va ?")).toBe(false);
  });

  it("sends onboarding to an unlinked number without a code", async () => {
    const { deps, agentCalls, sent, finished } = createDeps({
      identity: { isLinked: async () => false },
    });
    await handleMetaWebhook(signedRequest(payload("wamid.6", "Ahla")), deps);

    expect(agentCalls).toHaveLength(0);
    expect(sent).toEqual([{ to: "+21628287799", text: ONBOARDING_MESSAGE }]);
    expect(finished).toEqual([{ id: "wa:wamid.6", status: "done" }]);
  });

  it("sends the onboarding prompt at most twice per number", async () => {
    const { deps, sent, agentCalls } = createDeps({
      identity: { isLinked: async () => false },
    });
    for (const id of ["wamid.a", "wamid.b", "wamid.c"]) {
      await handleMetaWebhook(signedRequest(payload(id, "kifeh")), deps);
    }
    expect(sent).toHaveLength(2);
    expect(agentCalls).toHaveLength(0);
  });

  it("forwards an unlinked number that brings a ref or invite", async () => {
    const withRef = createDeps({ identity: { isLinked: async () => false } });
    await handleMetaWebhook(
      signedRequest(payload("wamid.7", "Ahla ya Sahbi ! ref ABC123")),
      withRef.deps,
    );
    expect(withRef.agentCalls).toHaveLength(1);

    const withInvite = createDeps({ identity: { isLinked: async () => false } });
    await handleMetaWebhook(
      signedRequest(payload("wamid.8", "invite: SAHBI-8F81D1")),
      withInvite.deps,
    );
    expect(withInvite.agentCalls).toHaveLength(1);
  });

  it("forwards a linked number with plain text", async () => {
    const { deps, agentCalls } = createDeps({ identity: { isLinked: async () => true } });
    await handleMetaWebhook(signedRequest(payload("wamid.9", "Ahla")), deps);
    expect(agentCalls).toHaveLength(1);
  });

  it("transcribes a voice note before forwarding it", async () => {
    const downloads: Array<{ mediaId: string; mimeType: string }> = [];
    const { deps, agentCalls } = createDeps({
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
    expect(agentCalls[0]?.text).toContain("[voice] salam 3aslema");
    expect(agentCalls[0]?.text).toContain("transcription d'un message vocal");
  });

  it("hands the voice transcript to the brain like typed text", async () => {
    const brainReply = vi.fn(async () => "✅ باهي، باش نفكرك");
    const { deps, agentCalls, sent } = createDeps({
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
    expect(agentCalls).toHaveLength(0);
    expect(sent).toEqual([{ to: "+21628287799", text: "✅ باهي، باش نفكرك" }]);
  });

  it("sends a generated image instead of a text reply", async () => {
    const images: Array<{ to: string; mimeType: string; caption: string }> = [];
    const { deps, agentCalls, sent } = createDeps({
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
    expect(agentCalls).toHaveLength(0);
  });

  it("answers an image request without a description as text", async () => {
    const { deps, sent } = createDeps({
      imageReply: async () => ({ kind: "text", text: "شنوة تحب نرسملك؟" }),
    });

    await handleMetaWebhook(signedRequest(payload("wamid.img2", "اصنع صورة")), deps);

    expect(sent).toEqual([{ to: "+21628287799", text: "شنوة تحب نرسملك؟" }]);
  });

  it("delivers the agent answer as an image when a direct URL is found", async () => {
    const deliver = vi.fn(async () => true);
    const { deps, sent } = createDeps({ deliverImageFromAnswer: deliver });

    await handleMetaWebhook(signedRequest(payload("wamid.img3", "صمم لي بوستر")), deps);

    expect(deliver).toHaveBeenCalledWith({
      phone: "+21628287799",
      answer: "3aslema men Sahbi",
      since: expect.any(Number),
    });
    expect(sent).toHaveLength(0);
  });

  it("falls back to the text answer when image delivery fails", async () => {
    const deliver = vi.fn(async () => false);
    const { deps, sent } = createDeps({ deliverImageFromAnswer: deliver });

    await handleMetaWebhook(signedRequest(payload("wamid.img4", "صمم لي بوستر")), deps);

    expect(sent).toEqual([{ to: "+21628287799", text: "3aslema men Sahbi" }]);
  });

  it("apologizes when transcription fails", async () => {
    const { deps, agentCalls, sent, finished } = createDeps({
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

    expect(agentCalls).toHaveLength(0);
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
    const { deps, agentCalls } = createDeps();
    await handleMetaWebhook(signedRequest(payload("wamid.us", "Hello", "16315551181")), deps);
    expect(agentCalls[0]?.text).toContain("+16315551181");
    expect(agentCalls[0]?.text).not.toContain("+21616315551181");
  });

  it("does not process the same message twice", async () => {
    const { deps, agentCalls } = createDeps();
    const body = payload("wamid.1", "Ahla");

    await handleMetaWebhook(signedRequest(body), deps);
    await handleMetaWebhook(signedRequest(body), deps);

    expect(agentCalls).toHaveLength(1);
  });

  it("rejects a bad signature before claiming the message", async () => {
    const { deps, agentCalls, claimed } = createDeps();
    const request = new Request("http://x/api/whatsapp/webhook", {
      method: "POST",
      headers: { "x-hub-signature-256": "sha256=deadbeef" },
      body: payload("wamid.1", "Ahla"),
    });

    const response = await handleMetaWebhook(request, deps);
    expect(response.status).toBe(401);
    expect(claimed.size).toBe(0);
    expect(agentCalls).toHaveLength(0);
  });

  it("marks a failed agent call and still answers Meta 200", async () => {
    const { deps, finished, sent } = createDeps({
      agent: { sendToAgent: vi.fn(async () => { throw new Error("agent down"); }) },
    });

    const response = await handleMetaWebhook(signedRequest(payload("wamid.2", "Ahla")), deps);
    expect(response.status).toBe(200);
    expect(finished).toEqual([{ id: "wa:wamid.2", status: "failed" }]);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("Semahni Sahbi, ma najamch njawb taw");
  });

  it("includes the quoted text before forwarding", async () => {
    const quotedText = vi.fn(async () => "Samahni, Sahbi ma yejawbech tawwa chweya.");
    const recordMessage = vi.fn(async () => {});
    const { deps, agentCalls } = createDeps({ quotedText, recordMessage });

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
    expect(agentCalls[0]?.text).toContain("Samahni, Sahbi ma yejawbech tawwa chweya.");
    expect(agentCalls[0]?.text).toContain("هذا شنو");
    expect(recordMessage).toHaveBeenCalled();
  });

  it("answers honestly when the brain fails instead of switching to the agent", async () => {
    const brainReply = vi.fn(async () => {
      throw new Error("model down");
    });
    const { deps, agentCalls, sent, finished } = createDeps({ brainReply });

    const response = await handleMetaWebhook(signedRequest(payload("wamid.4", "Ahla")), deps);
    expect(response.status).toBe(200);
    expect(agentCalls).toHaveLength(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("Samahni");
    expect(finished).toEqual([{ id: "wa:wamid.4", status: "failed" }]);
  });

  it("merges a message burst: the older turn is skipped when a newer one exists", async () => {
    const brainReply = vi.fn(async () => "ما لازمش يخدم");
    const newerInbound = vi.fn(async () => true);
    const { deps, sent, finished, agentCalls } = createDeps({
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
    expect(agentCalls).toHaveLength(0);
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

  it("replies through the brain without calling the shared agent", async () => {
    const brainReply = vi.fn(async () => "Ahla bik !");
    const { deps, agentCalls, sent, finished } = createDeps({ brainReply });
    const response = await handleMetaWebhook(signedRequest(payload("wamid.5", "salem")), deps);
    expect(response.status).toBe(200);
    expect(brainReply).toHaveBeenCalledWith({
      phone: "+21628287799",
      text: "salem",
      quotedText: null,
      messageId: "wamid.5",
    });
    expect(agentCalls).toHaveLength(0);
    expect(sent).toEqual([{ to: "+21628287799", text: "Ahla bik !" }]);
    expect(finished).toEqual([{ id: "wa:wamid.5", status: "done" }]);
  });

  it("falls back to the agent when the brain returns nothing", async () => {
    const brainReply = vi.fn(async () => null);
    const { deps, agentCalls } = createDeps({ brainReply });

    await handleMetaWebhook(signedRequest(payload("wamid.6", "salem")), deps);
    expect(agentCalls).toHaveLength(1);
  });

  it("works without a legacy OpenBot agent when the brain answers", async () => {
    const brainReply = vi.fn(async () => "جواب من العقل");
    const { deps, sent } = createDeps({ brainReply });
    deps.agent = undefined;

    await handleMetaWebhook(signedRequest(payload("wamid.noagent", "salem")), deps);

    expect(sent).toEqual([{ to: "+21628287799", text: "جواب من العقل" }]);
  });

  it("finishes quietly when neither the brain nor the legacy agent is available", async () => {
    const { deps, sent, finished } = createDeps();
    deps.agent = undefined;

    await handleMetaWebhook(signedRequest(payload("wamid.noagent2", "salem")), deps);

    expect(sent).toHaveLength(0);
    expect(finished).toEqual([{ id: "wa:wamid.noagent2", status: "done" }]);
  });

  it("answers invite-shaped messages deterministically without the agent", async () => {
    const resolve = vi.fn(async () => "✅ Accepté !");
    const { deps, agentCalls, sent, finished } = createDeps({
      invites: { resolve },
    });

    const response = await handleMetaWebhook(
      signedRequest(payload("wamid.3", "invite: SAHBI-D5B96D")),
      deps,
    );
    expect(response.status).toBe(200);
    expect(resolve).toHaveBeenCalledWith({ phone: "+21628287799", code: "SAHBI-D5B96D" });
    expect(agentCalls).toHaveLength(0);
    expect(sent).toEqual([{ to: "+21628287799", text: "✅ Accepté !" }]);
    expect(finished).toEqual([{ id: "wa:wamid.3", status: "done" }]);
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
