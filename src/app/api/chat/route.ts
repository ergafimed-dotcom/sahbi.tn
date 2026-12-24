/**
 * Public chat endpoint for the static site's "Essayer ici" window.
 *
 * The browser posts text only (plus a verified session code, an optional
 * invitation code and a short history); the server builds the same Sahbi
 * prompt as WhatsApp and asks the model chain for one bounded answer. No key,
 * token or prompt ever leaves the server. CORS is handled by src/proxy.ts.
 *
 * Gate: the account must be verified by email first (6-digit code entered
 * inside the window). Without a live session the endpoint returns
 * `gate: "verify"` and never calls the model — no reply exists before
 * activation. An account with no credits left gets `gate: "credits"`.
 */

import {
  aiTargets,
  generateTextWithFallback,
  shouldFallback,
  type TextFallbackResult,
} from "@/lib/ai/router";
import { getAccountStore } from "@/lib/accounts";
import { AppError } from "@/lib/contracts/errors";
import { activeCompass } from "@/lib/learning";
import { isAccountPlan, type AccountPlan } from "@/lib/contracts/plans";
import { logger } from "@/lib/logger";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";
import {
  activationCode,
  chatCodePreamble,
  extractSiteCode,
  siteChatSchema,
} from "@/lib/site-chat";
import { stripEmDashes } from "@/lib/text/style";
import { buildBrainPrompt } from "@/whatsapp/brain-turn";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Timeouts tuned for the site window, not for deep work:
 *   - one attempt gets 6 s (Nemotron normally answers in 1.7-3.3 s), so a
 *     hanging provider leaves room for the next target in the chain;
 *   - the first pass is capped at 18 s, a quick retry then gets 7 s more.
 * Worst case stays far below maxDuration, and the visitor sees a fallback
 * model instead of "Connexion impossible".
 */
const FIRST_TOTAL_MS = 18_000;
const FIRST_ATTEMPT_MS = 6_000;
const RETRY_TOTAL_MS = 7_000;
const RETRY_ATTEMPT_MS = 4_000;
/** Short, focused answers: the window is a chat, not a report. */
const MAX_OUTPUT_TOKENS = 700;

type Gate =
  | { ok: true; plan: AccountPlan; code: string | null; credits: number }
  | {
      ok: false;
      status: 402 | 403 | 503;
      gate: "verify" | "credits" | "unavailable";
      message: string;
    };

const VERIFY_GATE: Gate = {
  ok: false,
  status: 403,
  gate: "verify",
  message:
    "Vérifie ton email avec le code à 6 chiffres avant de discuter avec Sahbi.",
};

/**
 * Checks the session code opened by /api/email/verify. The account store is
 * the same one /compte uses, so an invalid or revoked session is refused.
 */
async function accountGate(rawSession: string | undefined): Promise<Gate> {
  const session = (rawSession ?? "").trim();
  if (!session) return VERIFY_GATE;

  try {
    const summary = await (await getAccountStore()).get(session);
    if (!summary) return VERIFY_GATE;
    const account = summary.account;
    if (!account.credits || account.credits <= 0) {
      return {
        ok: false,
        status: 402,
        gate: "credits",
        message: "Ton crédit est épuisé. Invite un ami pour gagner 25 points.",
      };
    }
    const plan = isAccountPlan(account.plan) ? account.plan : "free";
    // The account's own SAHBI father code is the WhatsApp chat activation
    // code (the short WA.ME-REF ref is conversion only, never activation).
    const code = activationCode({ referralCode: account.referralCode });
    return { ok: true, plan, code, credits: account.credits };
  } catch (error) {
    logger.warn("site_chat.gate_unavailable", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return {
      ok: false,
      status: 503,
      gate: "unavailable",
      message: "Vérification impossible un instant. Réessaie.",
    };
  }
}

export async function POST(request: Request): Promise<Response> {
  const limited = rateLimit(`site-chat:${clientKey(request)}`, {
    limit: 12,
    windowMs: 60_000,
  });
  if (!limited.allowed) return rateLimitResponse(limited);

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Requête invalide." }, { status: 400 });
  }

  const parsed = siteChatSchema.safeParse(payload);
  if (!parsed.success) {
    return Response.json({ error: "Requête invalide." }, { status: 400 });
  }

  const { message, history } = parsed.data;
  const gate = await accountGate(parsed.data.sessionCode);
  if (!gate.ok) {
    return Response.json(
      { error: gate.message, gate: gate.gate, activated: false },
      { status: gate.status, headers: { "cache-control": "no-store" } },
    );
  }

  // The invitation code in the URL is untrusted context; the account's own
  // code wins so the prompt always matches the verified account.
  const referral = extractSiteCode(parsed.data.code);
  // Same learning compass as WhatsApp so lessons also shape site answers.
  const compass = await activeCompass();
  const { systemPrompt, userMessage } = buildBrainPrompt({
    text: message,
    history: history ?? [],
    plan: gate.plan,
    compass,
    channel: "site",
  });
  const system = [
    systemPrompt,
    chatCodePreamble(gate.code),
    referral ? `[كود دعوة المستخدم: ${referral}]` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    // The site window answers with Gemini directly. OpenRouter's free matrix
    // timed out on every recent production request and burned the budget
    // before Gemini was tried (logs, 2026-12-16), so it is isolated from this
    // task. The router structure is unchanged: a provider is re-added in
    // TASK_PROVIDER_ORDER when it is stable again.
    const targets = aiTargets("site_chat");
    const ask = (maxTotalMs: number, attemptTimeoutMs: number): Promise<TextFallbackResult> =>
      generateTextWithFallback(
        "site_chat",
        {
          systemPrompt: system,
          history: history ?? [],
          userMessage,
          timeoutMs: maxTotalMs,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
        },
        { targets, maxTotalMs, attemptTimeoutMs },
      );

    let answer: TextFallbackResult;
    try {
      answer = await ask(FIRST_TOTAL_MS, FIRST_ATTEMPT_MS);
    } catch (error) {
      // One quick retry on transient failures (timeout, 429, 5xx, network):
      // the chain already rotated keys, a second short pass often lands.
      const retryable = !(error instanceof AppError) || shouldFallback(error);
      if (!retryable) throw error;
      logger.warn("site_chat.retry", {
        message: error instanceof Error ? error.message : "unknown",
      });
      answer = await ask(RETRY_TOTAL_MS, RETRY_ATTEMPT_MS);
    }

    return Response.json(
      {
        reply: stripEmDashes(answer.text),
        activated: true,
        credits: gate.credits,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    logger.error("site_chat.failed", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return Response.json(
      { error: "Sahbi est indisponible un instant. Réessaie." },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}
