/**
 * One outgoing text path for every chat reply, testable end to end.
 *
 * Order of operations (each one covered by unit tests):
 *   1. an over-long or code-heavy answer is published as a page first; when
 *      publishing fails the FULL text is kept (never traded for an apology),
 *   2. every page link is sanitised: invented hosts removed, official links
 *      HEAD-checked, links published in this same request exempted,
 *   3. the text leaves in paced batches (chunkPauseMs), renewing the typing
 *      indicator between batches when the inbound message id is known.
 *
 * The WhatsApp route and the durable job loop both use this factory, so a
 * follow-up message gets exactly the same link guard and pacing as a reply.
 */

import { needsExternalPage } from "@/lib/pages/answer";
import { sanitizeOutgoingLinks, type OutgoingLinkCheck } from "@/lib/pages/links";
import { stripLeakedToolTraces, TOOL_TRACE_FALLBACK } from "@/lib/text/tool-trace";

import { fitsSingleMetaMessage } from "./meta";
import { chunkPauseMs } from "./rhythm";

export interface OutgoingLogger {
  info?(event: string, fields?: Record<string, unknown>): void;
  warn?(event: string, fields?: Record<string, unknown>): void;
}

export interface OutgoingBatchSendInput {
  to: string;
  text: string;
  pauseMs: (index: number) => number;
  messageId?: string;
  dedupeKey?: string;
  requireCredits?: boolean;
}

export interface OutgoingTextDeps {
  /** Real sender (sendMetaText), injected so tests see the exact batches. */
  send(input: OutgoingBatchSendInput): Promise<string[]>;
  /** Publishes a long answer and resolves with its public URL. */
  publishPage?(phone: string, content: string): Promise<string>;
  /** Link guard, injectable for tests. */
  sanitize?(
    text: string,
    options: { exempt?: readonly string[] },
  ): Promise<OutgoingLinkCheck>;
  logger?: OutgoingLogger;
  /** Runs after the batches were accepted (persisting the Meta ids). */
  onSent?(input: { ids: string[]; text: string }): Promise<void> | void;
}

export interface SendOutgoingTextInput {
  to: string;
  text: string;
  /** Inbound Meta id: renews the typing indicator between batches. */
  messageId?: string;
  /** Links published during this request: never HEAD-checked right after. */
  exemptLinks?: readonly string[];
  /** Outbound guard dedupe base for this reply. */
  dedupeKey?: string;
  /** False skips the account/credit gate (onboarding, pairing replies). */
  requireCredits?: boolean;
}

const EMPTY_CHECK: OutgoingLinkCheck = { text: "", broken: [], replaced: [] };

export function createOutgoingTextSender(deps: OutgoingTextDeps) {
  const sanitize = deps.sanitize ?? sanitizeOutgoingLinks;

  return async function sendOutgoingText(
    input: SendOutgoingTextInput,
  ): Promise<{ ids: string[]; text: string }> {
    // Last gate before anything is published or sent: internal tool-call
    // syntax (declaration:default_api:...) must never reach a user.
    let finalText = input.text;
    const withoutTrace = stripLeakedToolTraces(finalText);
    if (withoutTrace !== finalText.trim()) {
      deps.logger?.warn?.("whatsapp.tool_trace_stripped", {
        removed: Math.max(0, finalText.length - withoutTrace.length),
      });
      finalText = withoutTrace.length > 0 ? withoutTrace : TOOL_TRACE_FALLBACK;
    }
    const fresh = new Set(input.exemptLinks ?? []);

    // One Service message per answer: anything that would be split into
    // several WhatsApp text chunks (or is already page-worthy) becomes one
    // page link instead.
    if (
      deps.publishPage &&
      (needsExternalPage(finalText) || !fitsSingleMetaMessage(finalText))
    ) {
      const startedAt = Date.now();
      try {
        const url = await deps.publishPage(input.to, finalText);
        finalText = `✅ هاك الصفحة كاملة:\n${url}`;
        fresh.add(url);
        deps.logger?.info?.("whatsapp.long_text_published", {
          durationMs: Date.now() - startedAt,
          length: input.text.length,
        });
      } catch (error) {
        deps.logger?.warn?.("whatsapp.long_text_publish_failed", {
          tool: "publishTextPage",
          durationMs: Date.now() - startedAt,
          length: input.text.length,
          error: error instanceof Error ? error.message : String(error),
        });
        // The answer is never lost: the safe splitter sends the full text.
        finalText = input.text;
      }
    }

    const checked = await sanitize(finalText, { exempt: [...fresh] }).catch(
      () => ({ ...EMPTY_CHECK, text: finalText }),
    );
    finalText = checked.text;
    if (checked.broken.length > 0 || checked.replaced.length > 0) {
      deps.logger?.warn?.("whatsapp.invalid_page_link", {
        broken: checked.broken.length,
        replaced: checked.replaced.length,
      });
      finalText = `${finalText}\n\nالرابط القديم ما بقاش يخدم — اطلب مني الصفحة من جديد ونعطيك رابط جديد.`;
    }

    const ids = await deps.send({
      to: input.to,
      text: finalText,
      pauseMs: chunkPauseMs,
      ...(input.messageId ? { messageId: input.messageId } : {}),
      ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
      ...(input.requireCredits !== undefined
        ? { requireCredits: input.requireCredits }
        : {}),
    });
    await deps.onSent?.({ ids, text: finalText });
    return { ids, text: finalText };
  };
}
