/** Meta WhatsApp Cloud API helpers: signature, parsing and sending. */

import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";

import { splitMessage } from "./text-split";
import {
  getDefaultOutboundGuard,
  type OutboundCategory,
  type OutboundGuard,
} from "./outbound-guard";
import { stripEmDashes } from "@/lib/text/style";

export const META_TEXT_LIMIT = 4096;

export interface MetaInboundText {
  kind: "text";
  messageId: string;
  /** Digits as sent by Meta (usually with the country code). */
  from: string;
  text: string;
  timestamp: Date;
  /** Meta id of the quoted message when this text replies to another one. */
  quotedId?: string;
}

export interface MetaInboundAudio {
  kind: "audio";
  messageId: string;
  from: string;
  mediaId: string;
  mimeType: string;
  timestamp: Date;
}

export interface MetaInboundFile {
  kind: "image" | "document";
  messageId: string;
  from: string;
  mediaId: string;
  mimeType: string;
  /** Caption written with the file, when present. */
  caption?: string;
  /** Original file name for documents. */
  filename?: string;
  timestamp: Date;
}

export type MetaInboundMessage = MetaInboundText | MetaInboundAudio | MetaInboundFile;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Constant-time check of X-Hub-Signature-256 (sha256=<hex>). */
export function verifyMetaSignature(
  rawBody: string,
  header: string | null,
  appSecret: string,
): boolean {
  if (!header) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!match?.[1]) return false;

  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  const provided = Buffer.from(match[1], "hex");
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function readTimestamp(raw: Record<string, unknown>): Date {
  const seconds = Number(raw.timestamp);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : new Date();
}

/** Defensive extraction of inbound text/audio messages; never throws. */
export function parseMetaMessages(payload: unknown): MetaInboundMessage[] {
  const messages: MetaInboundMessage[] = [];
  if (!isRecord(payload)) return messages;

  for (const entry of asArray(payload.entry)) {
    if (!isRecord(entry)) continue;
    for (const change of asArray(entry.changes)) {
      if (!isRecord(change)) continue;
      const value = change.value;
      if (!isRecord(value)) continue;

      for (const raw of asArray(value.messages)) {
        if (!isRecord(raw)) continue;

        const messageId = nonEmptyString(raw.id);
        const from = nonEmptyString(raw.from);
        if (!messageId || !from) continue;

        if (raw.type === "text") {
          const text = isRecord(raw.text) ? nonEmptyString(raw.text.body) : undefined;
          if (!text) continue;
          const context = isRecord(raw.context) ? raw.context : undefined;
          const quotedId = context ? nonEmptyString(context.id) : undefined;
          messages.push({
            kind: "text",
            messageId,
            from,
            text,
            timestamp: readTimestamp(raw),
            ...(quotedId ? { quotedId } : {}),
          });
          continue;
        }

        if (raw.type === "audio" && isRecord(raw.audio)) {
          const mediaId = nonEmptyString(raw.audio.id);
          if (!mediaId) continue;
          messages.push({
            kind: "audio",
            messageId,
            from,
            mediaId,
            mimeType: nonEmptyString(raw.audio.mime_type) ?? "audio/ogg",
            timestamp: readTimestamp(raw),
          });
          continue;
        }

        if ((raw.type === "image" || raw.type === "document") && isRecord(raw[raw.type])) {
          const node = raw[raw.type] as Record<string, unknown>;
          const mediaId = nonEmptyString(node.id);
          if (!mediaId) continue;
          const caption = nonEmptyString(node.caption);
          const filename = raw.type === "document" ? nonEmptyString(node.filename) : undefined;
          messages.push({
            kind: raw.type,
            messageId,
            from,
            mediaId,
            mimeType:
              nonEmptyString(node.mime_type) ??
              (raw.type === "image" ? "image/jpeg" : "application/octet-stream"),
            timestamp: readTimestamp(raw),
            ...(caption ? { caption } : {}),
            ...(filename ? { filename } : {}),
          });
        }
      }
    }
  }

  return messages;
}

/** Text-only view kept for callers that ignore media. */
export function parseMetaTextMessages(payload: unknown): MetaInboundText[] {
  return parseMetaMessages(payload).filter(
    (message): message is MetaInboundText => message.kind === "text",
  );
}

export const META_STATUS_VALUES = ["sent", "delivered", "read", "failed", "deleted"] as const;
export type MetaMessageStatusValue = (typeof META_STATUS_VALUES)[number];

export interface MetaMessageStatus {
  /** Meta message id (wamid) the status refers to. */
  messageId: string;
  status: MetaMessageStatusValue;
  /** E.164 recipient when Meta provided recipient_id, else null. */
  recipientPhone: string | null;
  occurredAt: Date;
  errorCode: number | null;
  errorTitle: string | null;
  errorMessage: string | null;
  /** The original status object for audit/debug. */
  raw: Record<string, unknown>;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function isMetaStatusValue(value: unknown): value is MetaMessageStatusValue {
  return (
    typeof value === "string" &&
    (META_STATUS_VALUES as readonly string[]).includes(value)
  );
}

/** Defensive extraction of Meta delivery status callbacks; never throws. */
export function parseMetaStatuses(payload: unknown): MetaMessageStatus[] {
  const statuses: MetaMessageStatus[] = [];
  if (!isRecord(payload)) return statuses;

  for (const entry of asArray(payload.entry)) {
    if (!isRecord(entry)) continue;
    for (const change of asArray(entry.changes)) {
      if (!isRecord(change)) continue;
      const value = change.value;
      if (!isRecord(value)) continue;

      for (const raw of asArray(value.statuses)) {
        if (!isRecord(raw)) continue;
        const messageId = nonEmptyString(raw.id);
        if (!messageId || !isMetaStatusValue(raw.status)) continue;

        const recipientDigits = (nonEmptyString(raw.recipient_id) ?? "").replace(/\D/g, "");
        const errors = asArray(raw.errors).filter(isRecord);
        const firstError = errors[0];
        statuses.push({
          messageId,
          status: raw.status,
          recipientPhone: recipientDigits.length > 0 ? `+${recipientDigits}` : null,
          occurredAt: readTimestamp(raw),
          errorCode: firstError ? numberOrNull(firstError.code) : null,
          errorTitle: firstError ? nonEmptyString(firstError.title) ?? null : null,
          errorMessage: firstError ? nonEmptyString(firstError.message) ?? null : null,
          raw,
        });
      }
    }
  }

  return statuses;
}

/** Splits on code points so an emoji is never cut in half. */
export function chunkMetaText(text: string, limit: number = META_TEXT_LIMIT): string[] {
  if (limit <= 0) throw new Error("limit must be positive");
  const chars = Array.from(text);
  const chunks: string[] = [];
  for (let index = 0; index < chars.length; index += limit) {
    chunks.push(chars.slice(index, index + limit).join(""));
  }
  return chunks.length > 0 ? chunks : [""];
}

/**
 * True when `text` leaves as ONE WhatsApp text message. Every extra chunk is
 * a separate Service message (and potentially separately billed), so callers
 * publish long answers as a page instead of splitting them.
 */
export function fitsSingleMetaMessage(
  text: string,
  limit: number = META_TEXT_LIMIT,
): boolean {
  return (
    splitMessage(stripEmDashes(text), limit).filter((chunk) => chunk.length > 0).length <= 1
  );
}

export interface MetaSendConfig {
  accessToken: string;
  phoneNumberId: string;
  apiVersion: string;
  fetchImpl?: typeof fetch;
  /** Waits between two text batches; tests inject a no-op. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Outbound guard override for tests. When absent, the env-backed Supabase
   * guard is used, which blocks by default until WHATSAPP_OUTBOUND_ENABLED=true.
   */
  guard?: OutboundGuard;
}

interface PostMetaGuardOptions {
  dedupeKey?: string;
  requireCredits?: boolean;
}

function outboundCategoryForPayload(payload: unknown): OutboundCategory | null {
  if (!isRecord(payload)) return null;
  // Read receipts and typing indicators are status calls, not messages.
  if (payload.status === "read" || payload.type === undefined) return null;
  switch (payload.type) {
    case "text":
      return "text";
    case "template":
      return "template";
    case "image":
      return "image";
    case "document":
      return "document";
    case "audio":
      return "voice";
    case "reaction":
      return "reaction";
    default:
      return null;
  }
}

async function settleGuard(
  guard: OutboundGuard | null,
  input: Parameters<OutboundGuard["settle"]>[0],
): Promise<void> {
  if (!guard) return;
  try {
    await guard.settle(input);
  } catch {
    // Logging the outcome must never break or duplicate a delivery.
  }
}

async function postMeta(
  payload: unknown,
  config: MetaSendConfig,
  guardOptions: PostMetaGuardOptions = {},
): Promise<unknown> {
  const category = outboundCategoryForPayload(payload);
  const guard = category ? (config.guard ?? getDefaultOutboundGuard()) : null;
  let attemptId: string | null = null;
  if (guard && category) {
    const to = isRecord(payload) && typeof payload.to === "string" ? payload.to : "";
    const reservation = await guard.reserve({
      to,
      category,
      ...(guardOptions.dedupeKey ? { dedupeKey: guardOptions.dedupeKey } : {}),
      ...(guardOptions.requireCredits !== undefined
        ? { requireCredits: guardOptions.requireCredits }
        : {}),
    });
    attemptId = reservation.attemptId;
  }

  const fetchImpl = config.fetchImpl ?? fetch;
  const url = `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    await settleGuard(guard, {
      attemptId,
      status: "failed",
      reason: error instanceof Error ? error.message.slice(0, 200) : "network_error",
    });
    throw error;
  }

  const detail = await response.text().catch(() => "");
  if (!response.ok) {
    await settleGuard(guard, {
      attemptId,
      status: "failed",
      reason: `meta_http_${response.status}`,
    });
    throw new Error(`Meta send failed (${response.status}): ${detail.slice(0, 200)}`);
  }

  let parsed: unknown = null;
  try {
    parsed = detail ? JSON.parse(detail) : null;
  } catch {
    parsed = null;
  }
  const messages = (parsed as { messages?: Array<{ id?: unknown }> } | null)?.messages;
  const waMessageId = typeof messages?.[0]?.id === "string" ? messages[0].id : null;
  await settleGuard(guard, { attemptId, status: "sent", waMessageId });
  return parsed;
}

/**
 * Sends text and resolves with the Meta message ids, one per chunk.
 *
 * Long text is split on meaning (see `text-split.ts`), not mid-word, and a
 * pause separates the batches so the answer reads like a person sending a few
 * messages instead of one wall of text. The pause can be a gradient (see
 * `chunkPauseMs`); when the inbound `messageId` is known, the "typing…"
 * indicator is renewed before each new batch.
 */
export async function sendMetaText(
  input: {
    to: string;
    text: string;
    /** Constant pause, or a per-batch gradient (1 = pause before batch 2). */
    pauseMs?: number | ((index: number) => number);
    /** Inbound Meta id: renews the typing indicator between batches. */
    messageId?: string;
    /** Dedupe base for the outbound guard (defaults to the inbound id). */
    dedupeKey?: string;
    /** False skips the account/credit gate (onboarding, pairing replies). */
    requireCredits?: boolean;
  },
  config: MetaSendConfig,
): Promise<string[]> {
  const sleep =
    config.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const chunks = splitMessage(stripEmDashes(input.text), META_TEXT_LIMIT);
  const ids: string[] = [];
  const dedupeBase =
    input.dedupeKey ?? (input.messageId ? `text:${input.messageId}` : undefined);
  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index]!;
    if (chunk.length === 0) continue;
    if (index > 0) {
      // Best effort: a failed indicator never costs the answer.
      if (input.messageId) {
        await sendMetaTypingIndicator(input.messageId, config).catch(() => {});
      }
      const pause =
        typeof input.pauseMs === "function" ? input.pauseMs(index) : input.pauseMs;
      if (pause && pause > 0) await sleep(pause);
    }
    const result = await postMeta(
      {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: input.to,
        type: "text",
        text: { body: chunk, preview_url: false },
      },
      config,
      {
        ...(dedupeBase ? { dedupeKey: `${dedupeBase}:${index}` } : {}),
        ...(input.requireCredits !== undefined
          ? { requireCredits: input.requireCredits }
          : {}),
      },
    );
    const messages = (result as { messages?: Array<{ id?: unknown }> } | null)?.messages;
    const id = messages?.[0]?.id;
    if (typeof id === "string" && id !== "") ids.push(id);
  }
  return ids;
}

/**
 * Sends an approved WhatsApp template message. Used for reminders that fall
 * outside Meta's 24-hour customer service window (error 131047 on free text).
 */
export async function sendMetaTemplate(
  input: {
    to: string;
    name: string;
    language: string;
    bodyParams?: string[];
    dedupeKey?: string;
    requireCredits?: boolean;
  },
  config: MetaSendConfig,
): Promise<string[]> {
  const parameters = (input.bodyParams ?? []).slice(0, 5).map((text) => ({
    type: "text",
    text: text.slice(0, 1024),
  }));
  const components =
    parameters.length > 0 ? [{ type: "body", parameters }] : undefined;
  const result = await postMeta(
    {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: input.to,
      type: "template",
      template: {
        name: input.name,
        language: { code: input.language },
        ...(components ? { components } : {}),
      },
    },
    config,
    {
      ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
      ...(input.requireCredits !== undefined ? { requireCredits: input.requireCredits } : {}),
    },
  );
  const messages = (result as { messages?: Array<{ id?: unknown }> } | null)?.messages;
  const id = messages?.[0]?.id;
  return typeof id === "string" && id !== "" ? [id] : [];
}

/** Uploads media bytes and resolves with the Meta media id. */
export async function uploadMetaMedia(
  input: { bytes: Uint8Array; mimeType: string; filename?: string },
  config: MetaSendConfig,
): Promise<string> {
  const fetchImpl = config.fetchImpl ?? fetch;
  const url = `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/media`;

  // Let fetch set the multipart boundary itself: never set content-type here.
  // Copy into a fresh ArrayBuffer-backed view so the Blob type accepts it.
  const copy = new Uint8Array(input.bytes.byteLength);
  copy.set(input.bytes);
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", input.mimeType);
  form.append("file", new Blob([copy], { type: input.mimeType }), input.filename ?? "image");

  const response = await fetchImpl(url, {
    method: "POST",
    headers: { authorization: `Bearer ${config.accessToken}` },
    body: form,
  });
  const detail = await response.text().catch(() => "");
  if (!response.ok) {
    throw new Error(`Meta media upload failed (${response.status}): ${detail.slice(0, 200)}`);
  }
  try {
    const parsed = JSON.parse(detail) as { id?: unknown };
    if (typeof parsed.id === "string" && parsed.id !== "") return parsed.id;
  } catch {
    // Fall through to the explicit error below.
  }
  throw new Error("Meta media upload returned no id.");
}

/** Sends an already uploaded image by media id. */
export async function sendMetaImage(
  input: {
    to: string;
    mediaId: string;
    caption?: string;
    dedupeKey?: string;
    requireCredits?: boolean;
  },
  config: MetaSendConfig,
): Promise<void> {
  await postMeta(
    {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: input.to,
      type: "image",
      image: {
        id: input.mediaId,
        ...(input.caption ? { caption: input.caption } : {}),
      },
    },
    config,
    {
      ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
      ...(input.requireCredits !== undefined ? { requireCredits: input.requireCredits } : {}),
    },
  );
}

/** Sends a document (PDF, SVG, ZIP...) by uploaded media id. */
export async function sendMetaDocument(
  input: {
    to: string;
    mediaId: string;
    filename: string;
    caption?: string;
    dedupeKey?: string;
    requireCredits?: boolean;
  },
  config: MetaSendConfig,
): Promise<void> {
  await postMeta(
    {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: input.to,
      type: "document",
      document: {
        id: input.mediaId,
        filename: input.filename,
        ...(input.caption ? { caption: input.caption } : {}),
      },
    },
    config,
    {
      ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
      ...(input.requireCredits !== undefined ? { requireCredits: input.requireCredits } : {}),
    },
  );
}

/** Sends an audio message (voice reply) by uploaded media id. */
export async function sendMetaVoice(
  input: { to: string; mediaId: string; dedupeKey?: string; requireCredits?: boolean },
  config: MetaSendConfig,
): Promise<void> {
  await postMeta(
    {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: input.to,
      type: "audio",
      audio: { id: input.mediaId },
    },
    config,
    {
      ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
      ...(input.requireCredits !== undefined ? { requireCredits: input.requireCredits } : {}),
    },
  );
}

/** Reacts to one inbound message (a lightweight "I got it" hint). */
export async function sendMetaReaction(
  input: {
    to: string;
    messageId: string;
    emoji: string;
    dedupeKey?: string;
    requireCredits?: boolean;
  },
  config: MetaSendConfig,
): Promise<void> {
  await postMeta(
    {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: input.to,
      type: "reaction",
      reaction: { message_id: input.messageId, emoji: input.emoji },
    },
    config,
    {
      dedupeKey: input.dedupeKey ?? `reaction:${input.messageId}`,
      ...(input.requireCredits !== undefined ? { requireCredits: input.requireCredits } : {}),
    },
  );
}

/** Blue double checks for the user's message. */
export async function markMetaMessageRead(
  messageId: string,
  config: MetaSendConfig,
): Promise<void> {
  await postMeta(
    { messaging_product: "whatsapp", status: "read", message_id: messageId },
    config,
  );
}

/**
 * Marks the message read and shows the "typing…" indicator.
 * Meta hides it after ~25s, so callers renew it every 20s while working.
 * The Cloud API only supports the `text` indicator type today.
 */
export async function sendMetaTypingIndicator(
  messageId: string,
  config: MetaSendConfig,
): Promise<void> {
  await postMeta(
    {
      messaging_product: "whatsapp",
      status: "read",
      message_id: messageId,
      typing_indicator: { type: "text" },
    },
    config,
  );
}
