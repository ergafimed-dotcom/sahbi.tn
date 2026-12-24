/**
 * Step 2 of the email activation: check the 6-digit code, then open (or
 * reopen) the account that belongs to the address.
 *
 * A new email goes through open_account_session(), which grants the normal
 * 200 welcome credits. A known email simply returns its existing account and
 * primary session code, so verifying twice never duplicates an account or a
 * grant.
 *
 * This flow is fully separate from WhatsApp accounts and invitation rewards:
 * the 6-digit code comes from its own table, never links a WhatsApp identity
 * and never consumes an invitation slot.
 *
 * When the request carries a visitor id, the site chat is marked activated
 * for that visitor in the same call.
 */

import { randomBytes } from "node:crypto";

import { z } from "zod";

import {
  EMAIL_CODE_MAX_ATTEMPTS,
  emailCodeHash,
  isValidEmail,
  normalizeEmail,
} from "@/lib/email";
import { logger } from "@/lib/logger";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { emailVerifySchema, type EmailActivationResult } from "@/lib/site-chat";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface ConsumeResult {
  ok?: boolean;
  reason?: "missing" | "expired" | "mismatch" | "too_many";
  attemptsLeft?: number;
}

interface OpenResult {
  code?: string;
  created?: boolean;
  account?: {
    id: string;
    refs?: Record<string, string>;
    referralCode?: string;
    credits?: number;
    plan?: string;
  };
}

const MESSAGES: Record<string, string> = {
  missing: "Aucun code en attente : demande un nouveau code.",
  expired: "Code expiré : demande un nouveau code.",
  mismatch: "Code incorrect.",
  too_many: "Trop de tentatives : demande un nouveau code.",
};

export async function POST(request: Request): Promise<Response> {
  const ip = clientKey(request);
  const limited = rateLimit(`email-verify:${ip}`, { limit: 15, windowMs: 10 * 60_000 });
  if (!limited.allowed) {
    return rateLimitResponse(limited, "Trop de tentatives. Réessaie dans quelques minutes.");
  }

  let body: z.infer<typeof emailVerifySchema>;
  try {
    body = emailVerifySchema.parse(await request.json());
  } catch {
    return Response.json({ error: "Requête invalide." }, { status: 400 });
  }

  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) {
    return Response.json({ error: "Adresse email invalide." }, { status: 400 });
  }

  const admin = getSupabaseAdmin();

  let consumed: ConsumeResult = {};
  try {
    const { data, error } = await admin.rpc("email_code_consume", {
      p_email: email,
      p_code_hash: emailCodeHash(email, body.code),
      p_max_attempts: EMAIL_CODE_MAX_ATTEMPTS,
    });
    if (error) throw new Error(error.message);
    consumed = (data ?? {}) as ConsumeResult;
  } catch (error) {
    logger.error("email.verify.consume_failed", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return Response.json({ error: "Vérification impossible. Réessaie." }, { status: 503 });
  }

  if (!consumed.ok) {
    const reason = consumed.reason ?? "missing";
    return Response.json(
      {
        error: MESSAGES[reason] ?? "Code invalide.",
        reason,
        attemptsLeft: consumed.attemptsLeft ?? 0,
      },
      {
        status: reason === "too_many" ? 429 : 400,
        headers: { "cache-control": "no-store" },
      },
    );
  }

  let opened: OpenResult = {};
  try {
    // Email verification is its own flow: no invitation code is applied and
    // no WhatsApp identity is created here (the 6-digit code never touches
    // the invite tree or the 4-friend rewards).
    const { data, error } = await admin.rpc("open_email_account", {
      p_email: email,
      p_referral: null,
      p_code: `CONNECT:${randomBytes(16).toString("hex")}`,
    });
    if (error) throw new Error(error.message);
    opened = (data ?? {}) as OpenResult;
  } catch (error) {
    logger.error("email.verify.open_failed", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return Response.json(
      { error: "Compte indisponible pour le moment. Réessaie." },
      { status: 503 },
    );
  }

  const sessionCode = opened.code ?? opened.account?.id ?? "";
  if (!sessionCode || !opened.account) {
    logger.error("email.verify.empty_account", {});
    return Response.json({ error: "Compte introuvable." }, { status: 503 });
  }

  if (body.visitorId) {
    try {
      await admin.rpc("site_chat_activate", {
        p_visitor: body.visitorId,
        p_account_id: opened.account.id,
        p_email: email,
      });
    } catch (error) {
      // Activation of the chat limit must never fail the account opening.
      logger.warn("email.verify.visitor_activate_failed", {
        message: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  const credits = opened.account.credits ?? 0;
  const result: EmailActivationResult = {
    sessionCode,
    shortCode: opened.account.refs?.[sessionCode] ?? null,
    referralCode: opened.account.referralCode ?? "",
    credits,
    plan: opened.account.plan ?? "free",
    email,
    created: Boolean(opened.created),
    exhausted: credits <= 0,
  };

  return Response.json(result, { headers: { "cache-control": "no-store" } });
}
