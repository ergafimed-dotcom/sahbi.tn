/**
 * Public Meta WhatsApp webhook core: verification, signature check,
 * idempotent intake, dedupe/debounce, read receipt + typing, then the single
 * brain (`brainReply`) and delivery.
 *
 * The channel layer only does channel work: no LLM prompt, no account logic.
 * The brain dispatches the Sahbi tools in-process.
 */

import { createHash, timingSafeEqual } from "node:crypto";

import {
  analyzeUnavailableMedia,
  UNAVAILABLE_MEDIA_NOTE,
  UNAVAILABLE_MEDIA_REPLY,
  UNAVAILABLE_MEDIA_STORED,
} from "./media-notice";
import {
  parseMetaMessages,
  verifyMetaSignature,
  type MetaInboundMessage,
} from "./meta";
import { readBeforeTypingMs } from "./rhythm";
import { DELIVERY_FAILURE_REPLIES, pickVariant } from "@/lib/reply-variants";

export const MAX_WEBHOOK_BYTES = 1_000_000;

export interface InboundStore {
  /** Returns false when this message id was already claimed. */
  claim(eventId: string, input: { messageId: string; phone: string }): Promise<boolean>;
  finish(eventId: string, status: "done" | "failed"): Promise<void>;
  /** Inbound messages from this phone since an ISO timestamp (prompt cap). */
  countRecent?(phone: string, sinceIso: string): Promise<number>;
}

export interface AgentForwarder {
  sendToAgent(input: { text: string; clientMessageId: string }): Promise<string>;
}

/** Voice-note support: download the media, then transcribe it. */
export interface MediaPipeline {
  download(input: { mediaId: string; mimeType: string }): Promise<{
    bytes: Uint8Array;
    mimeType: string;
  }>;
  transcribe(input: { bytes: Uint8Array; mimeType: string }): Promise<string>;
  /**
   * Reads an inbound image/document (PDF, JPG, PNG, TXT...) for this phone
   * and returns the short answer to send. Optional: without it, files are
   * answered with a clear apology instead of silence.
   */
  analyze?(input: {
    phone: string;
    bytes: Uint8Array;
    mimeType: string;
    caption?: string;
    filename?: string;
  }): Promise<string>;
}

/** Tells whether a WhatsApp number is already linked to a Sahbi account. */
export interface IdentityLookup {
  isLinked(phone: string): Promise<boolean>;
}

/**
 * Deterministic invite handling: a SAHBI-XXXXXX message is answered by
 * code (with the reply text to send back), never by the LLM agent, so it
 * cannot fall silent when the agent bridge is down.
 */
export interface InviteResolver {
  resolve(input: { phone: string; code: string }): Promise<string>;
}

export interface ReplySender {
  send(
    input: { to: string; text: string },
    /** Delivery metadata: the inbound Meta id drives the inter-batch typing. */
    context?: { messageId?: string },
  ): Promise<void>;
  /** Sends a generated image (uploaded media id or raw bytes handled by the caller). */
  sendImage?(input: {
    to: string;
    bytes: Uint8Array;
    mimeType: string;
    caption: string;
  }): Promise<void>;
  /** Sends a generated document (PDF, SVG, ZIP...) as a real WhatsApp file. */
  sendDocument?(input: {
    to: string;
    bytes: Uint8Array;
    mimeType: string;
    filename: string;
    caption?: string;
  }): Promise<void>;
  /** Sends an on-demand voice reply (audio message) as real WhatsApp media. */
  sendVoice?(input: { to: string; bytes: Uint8Array; mimeType: string }): Promise<void>;
  /** Blue double checks for the user's message. */
  markRead?(messageId: string): Promise<void>;
  /** Read receipt + "typing…" indicator (renewed every 20s while working). */
  typing?(messageId: string): Promise<void>;
  /** Optional one-emoji reaction on the user's own message. */
  react?(input: { to: string; messageId: string; emoji: string }): Promise<void>;
}

/** Outcome of the image path: a drawn image or a short text answer. */
export type ImageReply =
  | { kind: "image"; bytes: Uint8Array; mimeType: string; caption: string }
  | { kind: "text"; text: string };

/**
 * Outcome of the voice path: the audio to send, or a short notice when the
 * person asked for voice but no audio could be produced (allowance finished,
 * TTS not configured). Null from the dependency means "not a voice request".
 */
export type VoiceReplyDelivery =
  | { clips: ReadonlyArray<{ bytes: Uint8Array; mimeType: string }> }
  | { notice: string };

export interface WebhookTimers {
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
  setTimeout?(callback: () => void, ms: number): unknown;
  clearTimeout?(handle: unknown): void;
}

export const TYPING_RENEW_MS = 20_000;
/** After this delay the user gets a short "this may take a while" note. */
export const ACK_DELAY_MS = 8_000;
/** Consecutive messages within this window are merged into one answer. */
export const MESSAGE_DEBOUNCE_MS = 1_500;
import { pickWorkingAck, WORKING_ACK_PHRASES } from "./working-ack";
import { stripClosingPressure } from "./closing-pressure";

export { WORKING_ACK_PHRASES };

/** First pooled phrase, kept for callers that need a single default. */
export const WORKING_ACK_MESSAGE = WORKING_ACK_PHRASES[0];

const DEFAULT_TIMERS: WebhookTimers = {
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface WebhookLogger {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

export interface WebhookDeps {
  verifyToken: string;
  appSecret: string;
  inbound: InboundStore;
  /** Optional legacy OpenBot agent; absent on serverless deployments. */
  agent?: AgentForwarder;
  sender: ReplySender;
  identity?: IdentityLookup;
  invites?: InviteResolver;
  /** Resolves a quoted message id (user reply feature) to its text. */
  quotedText?(messageId: string): Promise<string | null>;
  /** Best-effort per-user conversation log (inbound side). */
  recordMessage?(input: {
    phone: string;
    waMessageId: string;
    role: "user" | "assistant";
    content: string;
  }): Promise<void>;
  /**
   * Debounce helper: true when a NEWER inbound message from the same phone
   * already exists. The older message is then left to the newer turn, which
   * reads both from the database (consecutive messages merged into one answer).
   */
  newerInbound?(input: { phone: string; messageId: string }): Promise<boolean>;
  /**
   * Recent conversation of THIS sender only, injected after the agent
   * context reset so continuity survives without any other sender's
   * history. Null when the sender has no recorded history yet.
   */
  userContext?(phone: string): Promise<string | null>;
  /**
   * Image path, tried before any text reply: returns a drawn image (sent as a
   * real WhatsApp image), a text answer, or null when the message is not an
   * image request. A throw falls through to the text paths after logging.
   */
  imageReply?(input: { phone: string; text: string }): Promise<ImageReply | null>;
  /**
   * Turns the agent's final answer into a real WhatsApp image when it carries
   * a direct image URL. Returns true when the image was delivered, false to
   * fall back to sending the answer as text.
   */
  deliverImageFromAnswer?(input: {
    phone: string;
    answer: string;
    /** Turn start (ms): only files written during this turn are delivered. */
    since?: number;
  }): Promise<boolean>;
  /**
   * Publishes an over-long or code-heavy agent answer on the user's page and
   * sends only the link. True means the text must not be sent as a message.
   */
  deliverLongAnswer?(input: { phone: string; answer: string }): Promise<boolean>;
  /** Persists one agent exchange in the per-user local memory. */
  rememberExchange?(input: {
    phone: string;
    userText: string;
    answer: string;
  }): Promise<void>;
  /**
   * On-demand voice reply. Called only when a spoken answer can be delivered
   * (sender supports audio) and after the brain produced its answer; the
   * implementation decides from `sourceText` whether the person asked for
   * voice explicitly. Returns null for an ordinary message, the audio when it
   * is ready, or a short notice when voice was asked but is unavailable
   * (allowance finished, no TTS provider). A throw is logged and the answer
   * is sent as text.
   */
  voiceReply?(input: {
    phone: string;
    /** The final answer, already stripped of closing pressure. */
    text: string;
    /** The inbound message: explicit-request detection reads this. */
    sourceText: string;
  }): Promise<VoiceReplyDelivery | null>;
  /**
   * Best-effort persistence of a delivered voice answer (audio has no Meta
   * text id), so the next turn still sees what was answered.
   */
  recordVoiceReply?(input: { phone: string; text: string }): Promise<void>;
  /**
   * The single brain: unified context + native tool calling. Null/empty means
   * "nothing to answer", a throw is answered honestly (never silently falls
   * back to the shared OpenBot agent).
   */
  brainReply?(input: {
    phone: string;
    text: string;
    quotedText: string | null;
    /** The inbound Meta id, already stored: never duplicate it in history. */
    messageId: string;
  }): Promise<string | null>;
  media?: MediaPipeline;
  logger?: WebhookLogger;
  /** Injectable timers for the typing-indicator renewal (tests). */
  timers?: WebhookTimers;
  /** Injectable human pause between read and typing (tests use a no-op). */
  sleep?: (ms: number) => Promise<void>;
  /** Emotional reaction hints; false disables them (default: on). */
  reactions?: boolean;
  /** Hands work to waitUntil (Vercel) so Meta gets its 200 immediately. */
  runInBackground?: (work: Promise<void>) => void;
}

const silentLogger: WebhookLogger = { info() {}, warn() {}, error() {} };

/** Sent to an unknown number that did not bring a ref/invite. No LLM call. */
export const ONBOARDING_MESSAGE =
  "Ahla bik ! Ena Sahbi👋\n" +
  "tnajam ted5ol lel site www.sahbi.tn\n" +
  "5outh code, eb3athouli bech nwali sahbek 😎";

/** At most two onboarding prompts per number in a rolling day. */
export const ONBOARDING_MAX_PROMPTS = 2;
const ONBOARDING_WINDOW_MS = 24 * 60 * 60 * 1000;

const VOICE_APOLOGY =
  "سمحني، ما سمعتش الفويس. عاود ابعثه صوت، ولا اكتبلي شنوة فيه.";

const MEDIA_APOLOGY =
  "سمحني، ما نجّمتش نقرا الفايل هذا. ابعث PDF أو JPG/PNG أو TXT، ولا اكتبلي المحتوى.";

const EMOTIONAL_HINTS: ReadonlyArray<{ pattern: RegExp; emoji: string }> = [
  {
    pattern:
      /(برافو|يعطيك الصحة|عاشت\s*[اإ]يدك|مبروك|نحبك|شكرا برشا|مزيان|رائع|هايل|عظيم|أحلى|احلى|excellent|parfait|génial|genial|merci beaucoup|bravo|félicitations|felicitations|congrats)/i,
    emoji: "🥰",
  },
  {
    pattern: /(هههه|ههه+|\bmdr\b|\blol\b|\bptdr\b|hahaha|😂|🤣)/i,
    emoji: "😂",
  },
  {
    pattern: /(غضب|قهر|حرق دمي|ما يزيش|يغيظ|\bbegar\b|\bmarre\b|m'énerve|m'enerve)/i,
    emoji: "😤",
  },
  {
    pattern:
      /(حزين|حزينة|مشوم|الله يرحم|ربي يرحم|توف[ىي]|وفاة|condoléances|condoleances|\bdeuil\b|je suis triste)/i,
    emoji: "😟",
  },
  {
    pattern: /(وا+و|\bwow+\b|incroyable|مفاجأة|ما هذا)/i,
    emoji: "😲",
  },
  {
    pattern:
      /(ما\s*فهمت?ش|موش واضح|مش واضح|حاصل|je comprends pas|je n'ai pas compris|\bconfus)/i,
    emoji: "🤔",
  },
];

/**
 * One lightweight reaction hint matching the message: a feeling first when
 * it is clear (praise, joke, anger, sadness, surprise, confusion), otherwise
 * what Sahbi is about to do with it. Null = no reaction, so ordinary chat
 * stays quiet; at most one emoji per message.
 */
export function reactionFor(text: string): string | null {
  for (const hint of EMOTIONAL_HINTS) {
    if (hint.pattern.test(text)) return hint.emoji;
  }
  if (/(ابحث|بحث|لوج|\bsearch\b|\bcherche\b|\brecherche\b)/i.test(text)) return "🔍";
  if (/(فاتورة|facture|invoice|document|ملف|\bpdf\b)/i.test(text)) return "📄";
  if (/(فكرني|تذكير|مهمة|rappel|remind|\btask\b)/i.test(text)) return "⏰";
  if (/(اربط|ربط|link|connect|gmail|canva|github|slack|notion)/i.test(text)) return "🔗";
  if (/(صورة|تصميم|image|design|logo|affiche)/i.test(text)) return "🎨";
  if (/^\s*(تم|نعم|أيوه|ايوه|oui|ok|okay|done|yes)\s*[.!]?\s*$/i.test(text)) return "👍";
  return null;
}

/** Sent when the agent bridge is unreachable, instead of staying silent. */
export const AGENT_DOWN_MESSAGE =
  "Semahni Sahbi, ma najamch njawb taw 😎\n3awed ab3athli message ba3d chweya🙏 sahbi.tn";

/** True when the text carries something the agent can resolve as an account. */
export function carriesPairingCode(text: string): boolean {
  return (
    /\bref\s*[:\-]?\s*[A-Z0-9]{4,}/i.test(text) ||
    /\binvite?\s*[:\-]?\s*SAHBI-[A-Z0-9]{4,}/i.test(text) ||
    /\bSAHBI-[A-Z0-9]{4,}\b/i.test(text)
  );
}

/**
 * Meta sends the full international number without "+". Never apply the
 * Tunisian default here: a French or US sender must keep its own country code.
 */
function metaSenderE164(from: string): string {
  const digits = from.replace(/\D/g, "");
  return digits.length > 0 ? `+${digits}` : from;
}

function safeEquals(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a, "utf8").digest();
  const hashB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(hashA, hashB);
}

/** GET /api/whatsapp/webhook - Meta subscription handshake. */
export function handleMetaVerification(request: Request, verifyToken: string): Response {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge") ?? "";

  if (mode === "subscribe" && token !== null && safeEquals(token, verifyToken)) {
    return new Response(challenge, {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  return new Response("Forbidden", { status: 403 });
}

/** POST /api/whatsapp/webhook - inbound messages from Meta. */
export async function handleMetaWebhook(
  request: Request,
  deps: WebhookDeps,
): Promise<Response> {
  const logger = deps.logger ?? silentLogger;

  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > MAX_WEBHOOK_BYTES) {
    return new Response("Payload Too Large", { status: 413 });
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return new Response("Bad Request", { status: 400 });
  }
  if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BYTES) {
    return new Response("Payload Too Large", { status: 413 });
  }

  if (!verifyMetaSignature(rawBody, request.headers.get("x-hub-signature-256"), deps.appSecret)) {
    logger.warn("whatsapp.invalid_signature");
    return new Response("Unauthorized", { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  async function bestEffort(
    operation: (() => Promise<void>) | undefined,
    event: string,
  ): Promise<void> {
    if (!operation) return;
    try {
      await operation();
    } catch (error) {
      logger.warn(event, { error: error instanceof Error ? error.message : String(error) });
    }
  }

  /**
   * Delivers an on-demand voice answer. Best effort end to end: when voice is
   * not wired, not requested, out of allowance or a send fails, this returns
   * `{ delivered: false }` (plus a notice when the person explicitly asked
   * for voice) and the caller still sends the answer as text, so the person
   * is never left without a reply. Synthesis refunds its own reservation on
   * failure, so nothing is charged for audio that was not produced.
   */
  async function deliverVoiceReply(input: {
    phone: string;
    messageId: string;
    answer: string;
    sourceText: string;
  }): Promise<{ delivered: boolean; notice?: string }> {
    const { phone, messageId, answer, sourceText } = input;
    const sendVoice = deps.sender.sendVoice;
    if (!deps.voiceReply || !sendVoice) return { delivered: false };

    let delivery: VoiceReplyDelivery | null;
    try {
      delivery = await deps.voiceReply({ phone, text: answer, sourceText });
    } catch (error) {
      logger.warn("whatsapp.voice_reply_failed", {
        message_id: messageId,
        error: error instanceof Error ? error.message : String(error),
      });
      return { delivered: false };
    }
    if (!delivery) return { delivered: false };
    if ("notice" in delivery) return { delivered: false, notice: delivery.notice };
    if (delivery.clips.length === 0) return { delivered: false };

    try {
      for (const clip of delivery.clips) {
        await sendVoice({ to: phone, bytes: clip.bytes, mimeType: clip.mimeType });
      }
    } catch (error) {
      logger.error("whatsapp.voice_send_failed", {
        message_id: messageId,
        error: error instanceof Error ? error.message : String(error),
      });
      return { delivered: false };
    }

    if (deps.recordVoiceReply) {
      await bestEffort(
        () => deps.recordVoiceReply!({ phone, text: answer }),
        "whatsapp.voice_record_failed",
      );
    }
    logger.info("whatsapp.voice_reply_sent", {
      message_id: messageId,
      clips: delivery.clips.length,
    });
    return { delivered: true };
  }

  /**
   * Final gate before delivery. Generation takes seconds (p50 ≈ 6.5 s, p90
   * ≈ 13 s), so a follow-up often arrives while the answer is being written:
   * the 1.5 s pre-check cannot see it. The newer turn answers both messages
   * from the log, so sending this one too would duplicate or contradict it.
   * Only a definitive `true` skips; a failing lookup never blocks a reply.
   */
  async function supersededByNewer(
    message: MetaInboundMessage,
    phone: string,
    eventId: string,
  ): Promise<boolean> {
    if (!deps.newerInbound) return false;
    const newer = await deps
      .newerInbound({ phone, messageId: message.messageId })
      .catch(() => false);
    if (!newer) return false;
    logger.info("whatsapp.superseded", { message_id: message.messageId });
    await deps.inbound.finish(eventId, "done");
    return true;
  }

  async function processMessage(
    message: MetaInboundMessage,
    hasLaterInBatch = false,
  ): Promise<void> {
    const phone = metaSenderE164(message.from);
    const eventId = `wa:${message.messageId}`;

    const claimed = await deps.inbound.claim(eventId, {
      messageId: message.messageId,
      phone,
    });
    if (!claimed) {
      logger.info("whatsapp.duplicate", { message_id: message.messageId });
      return;
    }

    // Pairing-only gate: an unknown number gets the onboarding text, not the
    // agent (and no LLM tokens), unless it brings a ref/invite to resolve.
    let linked = true;
    if (deps.identity) {
      try {
        linked = await deps.identity.isLinked(phone);
      } catch (error) {
        logger.warn("whatsapp.identity_lookup_failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const entryText = message.kind === "text" ? message.text : "";
    if (!linked && !carriesPairingCode(entryText)) {
      let recent = 1;
      if (deps.inbound.countRecent) {
        try {
          recent = await deps.inbound.countRecent(
            phone,
            new Date(Date.now() - ONBOARDING_WINDOW_MS).toISOString(),
          );
        } catch (error) {
          logger.warn("whatsapp.onboarding_count_failed", {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      if (recent > ONBOARDING_MAX_PROMPTS) {
        await deps.inbound.finish(eventId, "done");
        logger.info("whatsapp.onboarding_limited", { message_id: message.messageId });
        return;
      }

      try {
        await deps.sender.send({ to: phone, text: ONBOARDING_MESSAGE });
        await deps.inbound.finish(eventId, "done");
        logger.info("whatsapp.unlinked_prompt", { message_id: message.messageId });
      } catch (error) {
        await deps.inbound.finish(eventId, "failed");
        logger.error("whatsapp.onboarding_failed", {
          message_id: message.messageId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }

    // Deterministic invite handling, before any LLM call and before the
    // typing feedback: a code-shaped message always gets a coded reply.
    const inviteMatch = entryText
      .trim()
      .match(/^(?:invite\s*:\s*|ref\s*:?\s*)?(SAHBI-[A-F0-9]{6})$/i);
    const matchedCode = inviteMatch?.[1];
    if (matchedCode && deps.invites) {
      const code = matchedCode.toUpperCase();
      // Keep the conversation log coherent without storing the code itself.
      if (deps.recordMessage) {
        await bestEffort(
          () =>
            deps.recordMessage!({
              phone,
              waMessageId: message.messageId,
              role: "user",
              content: "[code d'invitation]",
            }),
          "whatsapp.record_inbound_failed",
        );
      }
      try {
        const reply = await deps.invites.resolve({ phone, code });
        await deps.sender.send({ to: phone, text: reply });
        await deps.inbound.finish(eventId, "done");
      } catch (error) {
        await deps.inbound.finish(eventId, "failed");
        logger.error("whatsapp.invite_failed", {
          message_id: message.messageId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }

    // Fast feedback: read receipt first (the blue checks land immediately),
    // then a short human pause before the typing indicator. It should look
    // like Sahbi read the message before answering, not like a machine gun.
    // The pause is clamped (see `rhythm.ts`), so the response budget holds.
    const sleep =
      deps.sleep ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    if (deps.sender.typing) {
      if (deps.sender.markRead) {
        await bestEffort(
          () => deps.sender.markRead!(message.messageId),
          "whatsapp.mark_read_failed",
        );
      }
      await sleep(readBeforeTypingMs(entryText)).catch(() => {});
      await bestEffort(() => deps.sender.typing!(message.messageId), "whatsapp.typing_failed");
    } else if (deps.sender.markRead) {
      await bestEffort(
        () => deps.sender.markRead!(message.messageId),
        "whatsapp.mark_read_failed",
      );
    }

    // Meta hides the typing indicator after ~25s: renew it while working.
    const timers = deps.timers ?? DEFAULT_TIMERS;
    const typingTimer = deps.sender.typing
      ? timers.setInterval(() => {
          void bestEffort(
            () => deps.sender.typing!(message.messageId),
            "whatsapp.typing_failed",
          );
        }, TYPING_RENEW_MS)
      : null;

    try {
      let userText: string;
      try {
        if (message.kind === "text") {
          userText = message.text;
        } else if (message.kind === "audio") {
          if (!deps.media) throw new Error("media pipeline not configured");
          const media = await deps.media.download({
            mediaId: message.mediaId,
            mimeType: message.mimeType,
          });
          const transcript = await deps.media.transcribe(media);
          userText = `[voice] ${transcript}`;
        } else {
          if (!deps.media?.analyze) throw new Error("media analyze not configured");
          const media = await deps.media.download({
            mediaId: message.mediaId,
            mimeType: message.mimeType,
          });
          const analysis = await deps.media.analyze({
            phone,
            bytes: media.bytes,
            mimeType: media.mimeType,
            ...(message.caption ? { caption: message.caption } : {}),
            ...(message.filename ? { filename: message.filename } : {}),
          });
          userText = `[file] ${analysis}`;
        }
      } catch (error) {
        try {
          await deps.sender.send({
            to: phone,
            text: message.kind === "audio" ? VOICE_APOLOGY : MEDIA_APOLOGY,
          });
        } catch {
          // The failure is already logged below.
        }
        await deps.inbound.finish(eventId, "failed");
        logger.error("whatsapp.media_failed", {
          message_id: message.messageId,
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      // Quoted-reply support: Meta only sends the quoted message id, so
      // resolve its text from our own conversation log and show it to the
      // agent. Without this the agent literally cannot see what the
      // sender is answering to.
      let quotedResolved: string | null = null;
      if (message.kind === "text" && message.quotedId && deps.quotedText) {
        quotedResolved = await deps.quotedText(message.quotedId).catch(() => null);
        if (quotedResolved) {
          userText = `[En réponse à : "${quotedResolved.slice(0, 500)}"]\n${userText}`;
        }
      }

      // A marker like `<document omis>` is not content: store a neutral
      // sentinel instead of teaching the history a fake attachment.
      const unavailable = analyzeUnavailableMedia(userText);
      if (unavailable.hadPlaceholder) {
        userText =
          unavailable.text.length > 0 ? unavailable.text : UNAVAILABLE_MEDIA_STORED;
      }

      if (deps.recordMessage) {
        await bestEffort(
          () =>
            deps.recordMessage!({
              phone,
              waMessageId: message.messageId,
              role: "user",
              content: userText,
            }),
          "whatsapp.record_inbound_failed",
        );
      }

      // Debounce: people type in bursts ("واحد" then "اثنين" one second
      // later). A message with a continuation already waiting is never
      // answered: the last message of the burst answers for all of them and
      // reads the earlier ones from `messages` (stored just above). No answer
      // is lost, no double reply either.
      if (hasLaterInBatch || deps.newerInbound) {
        if (!hasLaterInBatch) {
          await new Promise<void>((resolve) => {
            const handle = timers.setTimeout?.(() => resolve(), MESSAGE_DEBOUNCE_MS);
            if (handle === undefined || handle === null) resolve();
          });
        }
        const newer =
          hasLaterInBatch ||
          (await deps
            .newerInbound!({ phone, messageId: message.messageId })
            .catch(() => false));
        if (newer) {
          logger.info("whatsapp.debounced", { message_id: message.messageId });
          await deps.inbound.finish(eventId, "done");
          return;
        }
      }

      // One-emoji reaction hint on the message being answered: a nod, not a
      // reply. Optional (`sender.react` absent or `reactions: false`), one
      // emoji max, and a failed reaction never blocks the answer.
      if (deps.sender.react && deps.reactions !== false && message.messageId.length > 0) {
        const emoji = reactionFor(userText);
        if (emoji) {
          await bestEffort(
            () => deps.sender.react!({ to: phone, messageId: message.messageId, emoji }),
            "whatsapp.react_failed",
          );
        }
      }

      let plainText =
        message.kind === "text"
          ? message.text
          : message.kind === "audio"
            ? `[تفريغ صوتي] ${userText.replace(/^\[voice\]\s*/, "")}`
            : userText;

      // The attachment never arrived: ask for a resend instead of letting the
      // model invent what the missing file contained. When real text came with
      // the marker, keep the text and add an explicit system note.
      const mediaNotice = analyzeUnavailableMedia(plainText);
      if (mediaNotice.onlyPlaceholder) {
        try {
          await deps.sender.send({ to: phone, text: UNAVAILABLE_MEDIA_REPLY });
          await deps.inbound.finish(eventId, "done");
          logger.info("whatsapp.media_placeholder", { message_id: message.messageId });
        } catch (error) {
          await deps.inbound.finish(eventId, "failed");
          logger.error("whatsapp.media_placeholder_send_failed", {
            message_id: message.messageId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        return;
      }
      if (mediaNotice.hadPlaceholder) {
        plainText = `${mediaNotice.text}\n${UNAVAILABLE_MEDIA_NOTE}`;
      }

      // Image path: a real WhatsApp image (or a short text answer) before
      // any text model call. Null means this was not an image request.
      if (deps.imageReply) {
        let image: ImageReply | null = null;
        try {
          image = await deps.imageReply({ phone, text: plainText });
        } catch (error) {
          logger.warn("whatsapp.image_failed", {
            message_id: message.messageId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        if (image?.kind === "image" && !deps.sender.sendImage) image = null;
        if (image) {
          try {
            if (image.kind === "text") {
              await deps.sender.send({ to: phone, text: image.text });
            } else {
              await deps.sender.sendImage!({
                to: phone,
                bytes: image.bytes,
                mimeType: image.mimeType,
                caption: image.caption,
              });
            }
            await deps.inbound.finish(eventId, "done");
            logger.info("whatsapp.image_processed", { message_id: message.messageId });
            return;
          } catch (error) {
            logger.error("whatsapp.image_send_failed", {
              message_id: message.messageId,
              error: error instanceof Error ? error.message : String(error),
            });
            await bestEffort(
              () =>
                deps.sender.send({
                  to: phone,
                  text: pickVariant(DELIVERY_FAILURE_REPLIES),
                }),
              "whatsapp.send_failed",
            );
            await deps.inbound.finish(eventId, "failed");
            return;
          }
        }
      }

      // Legacy/degraded agent path (no brain wired): voice notes enter it with
      // their transcript, so reminders and short answers work the same for
      // spoken and typed messages.
      // Main path: ONE brain (Supabase context + native tool calling, tools
      // dispatched in-process with the server-side identity). A failure is
      // answered honestly; it never silently falls back to the shared agent.
      if (deps.brainReply) {
        try {
          const reply = await deps.brainReply({
            phone,
            text: plainText,
            quotedText: quotedResolved,
            messageId: message.messageId,
          });
          if (reply && reply.trim().length > 0) {
            const answer = stripClosingPressure(reply);
            // A message that arrived during generation wins: its own turn
            // reads this one from the log and answers both.
            if (await supersededByNewer(message, phone, eventId)) return;
            // Voice only when explicitly requested; otherwise (or on any voice
            // failure) the answer leaves as text. A notice is appended when
            // the person asked for voice and none could be produced.
            const voice = await deliverVoiceReply({
              phone,
              messageId: message.messageId,
              answer,
              sourceText: plainText,
            });
            if (voice.delivered) {
              await deps.inbound.finish(eventId, "done");
              return;
            }
            await deps.sender.send(
              {
                to: phone,
                text: voice.notice ? `${answer}\n\n${voice.notice}` : answer,
              },
              { messageId: message.messageId },
            );
            await deps.inbound.finish(eventId, "done");
            logger.info("whatsapp.brain_processed", { message_id: message.messageId });
            return;
          }
        } catch (error) {
          logger.error("whatsapp.brain_failed", {
            message_id: message.messageId,
            error: error instanceof Error ? error.message : String(error),
          });
          await bestEffort(
            () =>
              deps.sender.send({
                to: phone,
                text: "Samahni, sarrmeli mochkel tawwa. A3awed eb3athli ba3d chweya 🙏",
              }),
            "whatsapp.brain_apology_failed",
          );
          await deps.inbound.finish(eventId, "failed");
          return;
        }
      }

      // Legacy/degraded mode only: deployments that wire no brain still use
      // the OpenBot agent below. Production always provides brainReply, so
      // the split this file used to have is gone from the real path.
      let contextBlock = "";
      if (deps.userContext) {
        const recent = await deps.userContext(phone).catch(() => null);
        if (recent) {
          contextBlock = `Contexte récent de cet utilisateur uniquement (ne jamais mentionner un autre utilisateur) :\n${recent}\n`;
        }
      }

      // A voice note reaches the agent as text: say so, otherwise it
      // answers "I cannot hear audio" instead of using the transcript.
      const voiceHint =
        message.kind === "audio"
          ? " L'entrée [voice] ci-dessous est la transcription d'un message vocal : réponds à son contenu, ne demande pas d'audio ni de texte."
          : "";

      const agentText = `[WhatsApp ${phone} | message_id ${message.messageId}] Utilisateur unique ${phone}. Ignore tout contexte d'autres utilisateurs. Commence par sahbi_get_user_context avec ce numéro. Ne mentionne jamais le solde, le code d'invitation ou le plan sauf si l'utilisateur demande explicitement les détails de son compte. Langue : réponds dans la langue du message. Si darja tunisienne, niveau advanced : grammaire tunisienne naturelle (ما...ش، موش، باش، قاعد، فمّة)، aucun mélange marocain/algérien/levantin, emprunts français courants seulement si naturels, ton adapté à la personne, et zéro fait inventé : si l'info manque, dis-le clairement.${voiceHint}\n${contextBlock}${userText}`;
      const legacyAgent = deps.agent;
      if (!legacyAgent) {
        // No legacy agent wired (serverless deployment): the brain already had
        // its chance above, so nothing else can answer this turn.
        logger.warn("whatsapp.agent_missing", { message_id: message.messageId });
        await deps.inbound.finish(eventId, "done");
        return;
      }
      try {

        // Long agent work (Canva, deep search...): after a few seconds send
        // a short "this may take a while" note, then the result when ready.
        let ackPromise: Promise<void> | null = null;
        const ackTimer =
          timers.setTimeout?.(() => {
            ackPromise = bestEffort(
              () =>
                deps.sender.send({
                  to: phone,
                  text: pickWorkingAck(message.messageId, phone),
                }),
              "whatsapp.ack_failed",
            );
          }, ACK_DELAY_MS) ?? null;
        let answer: string;
        const turnStartedAt = Date.now();
        try {
          // The legacy fallback agent is only used when no brain is wired.
          // Each message carries this sender's own recent context; there is
          // no shared-chat reset in the main path anymore.
          answer = await legacyAgent.sendToAgent({
            text: agentText,
            clientMessageId: eventId,
          });
        } finally {
          if (ackTimer !== null) timers.clearTimeout?.(ackTimer);
        }
        // Keep the order: the reassurance always lands before the answer.
        if (ackPromise) await ackPromise;
        // The agent path must write its turns too, otherwise the next
        // message loses what was just done.
        if (deps.rememberExchange) {
          await bestEffort(
            () =>
              deps.rememberExchange!({
                phone,
                userText,
                answer: stripClosingPressure(answer),
              }),
            "whatsapp.remember_exchange_failed",
          );
        }
        let deliveredAsImage = false;
        if (deps.deliverImageFromAnswer) {
          deliveredAsImage = await deps
            .deliverImageFromAnswer({ phone, answer, since: turnStartedAt })
            .catch(() => false);
        }
        let deliveredAsPage = false;
        if (!deliveredAsImage && deps.deliverLongAnswer) {
          deliveredAsPage = await deps
            .deliverLongAnswer({ phone, answer })
            .catch(() => false);
        }
        if (!deliveredAsImage && !deliveredAsPage && answer.trim().length > 0) {
          await deps.sender.send({ to: phone, text: stripClosingPressure(answer) });
        }
        await deps.inbound.finish(eventId, "done");
        logger.info("whatsapp.processed", { message_id: message.messageId });
      } catch (error) {
        // Never stay silent on an agent failure: tell the person to retry.
        try {
          await deps.sender.send({ to: phone, text: AGENT_DOWN_MESSAGE });
        } catch {
          // Already logged below; the send failure must not mask the cause.
        }
        await deps.inbound.finish(eventId, "failed");
        logger.error("whatsapp.processing_failed", {
          message_id: message.messageId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    } finally {
      if (typingTimer !== null) timers.clearInterval(typingTimer);
    }
  }

  const work = (async () => {
    const messages = parseMetaMessages(payload);
    for (let index = 0; index < messages.length; index += 1) {
      await processMessage(messages[index]!, index < messages.length - 1);
    }
  })();

  if (deps.runInBackground) {
    deps.runInBackground(work);
  } else {
    await work;
  }

  // Meta must get a fast 200 for a well-formed, correctly signed payload.
  return new Response("OK", { status: 200 });
}
