/**
 * Step 1 of the email activation: send a 6-digit code to the address.
 *
 * Rate limited twice (per IP and per address), then bounded again in the
 * database (5 codes per address per hour). The response never contains the
 * code in production; `emailDevEcho()` adds it for local testing only.
 */

import { z } from "zod";

import {
  EMAIL_CODE_MAX_PER_WINDOW,
  EMAIL_CODE_TTL_SECONDS,
  EMAIL_CODE_WINDOW_SECONDS,
  emailCodeHash,
  emailDeliveryConfigured,
  emailDevEcho,
  generateEmailCode,
  isValidEmail,
  maskEmail,
  normalizeEmail,
  sendEmailCode,
} from "@/lib/email";
import { logger } from "@/lib/logger";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { emailStartSchema, reentryState } from "@/lib/site-chat";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const bodySchema = emailStartSchema;

interface IssueResult {
  ok?: boolean;
  reason?: string;
  retryAfterSeconds?: number;
  ttlSeconds?: number;
}

export async function POST(request: Request): Promise<Response> {
  const ip = clientKey(request);
  const limited = rateLimit(`email-start:${ip}`, { limit: 6, windowMs: 10 * 60_000 });
  if (!limited.allowed) {
    return rateLimitResponse(limited, "Trop de demandes. Réessaie dans quelques minutes.");
  }

  if (!emailDeliveryConfigured()) {
    logger.error("email.start.not_configured", {});
    return Response.json(
      { error: "L'envoi d'email n'est pas configuré." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return Response.json({ error: "Requête invalide." }, { status: 400 });
  }

  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) {
    return Response.json({ error: "Adresse email invalide." }, { status: 400 });
  }

  const perAddress = rateLimit(`email-start:addr:${email}`, {
    limit: 3,
    windowMs: 10 * 60_000,
  });
  if (!perAddress.allowed) {
    return rateLimitResponse(perAddress, "Trop de codes demandés pour cette adresse.");
  }

  // Re-entry check BEFORE generating anything: a known address is restored by
  // /api/email/verify (open_email_account returns the existing account, never
  // a duplicate), and an empty balance is reported now instead of being
  // discovered after activation. The lookup never blocks sending the code.
  let reentry = reentryState(null);
  try {
    const { data } = await getSupabaseAdmin()
      .from("accounts")
      .select("credits,plan")
      .eq("email", email)
      .maybeSingle();
    reentry = reentryState(data as { credits?: number | null; plan?: string | null } | null);
  } catch (error) {
    logger.warn("email.start.reentry_lookup_failed", {
      message: error instanceof Error ? error.message : "unknown",
    });
  }

  const code = generateEmailCode();
  let issued: IssueResult = {};
  try {
    const { data, error } = await getSupabaseAdmin().rpc("email_code_issue", {
      p_email: email,
      p_code_hash: emailCodeHash(email, code),
      p_ttl_seconds: EMAIL_CODE_TTL_SECONDS,
      p_window_seconds: EMAIL_CODE_WINDOW_SECONDS,
      p_max_per_window: EMAIL_CODE_MAX_PER_WINDOW,
      p_ip: ip.slice(0, 64),
    });
    if (error) throw new Error(error.message);
    issued = (data ?? {}) as IssueResult;
  } catch (error) {
    logger.error("email.start.issue_failed", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return Response.json(
      { error: "Impossible de préparer le code. Réessaie." },
      { status: 503 },
    );
  }

  if (!issued.ok) {
    const retry = Math.max(1, Number(issued.retryAfterSeconds ?? 60));
    if (issued.reason === "too_many") {
      return Response.json(
        { error: "Trop de codes pour cette adresse. Réessaie plus tard.", retryAfterSeconds: retry },
        { status: 429, headers: { "retry-after": String(retry), "cache-control": "no-store" } },
      );
    }
    return Response.json({ error: "Adresse email invalide." }, { status: 400 });
  }

  const sent = await sendEmailCode({ to: email, code, lang: body.lang ?? "fr" });
  if (!sent.ok) {
    logger.error("email.start.send_failed", {
      reason: sent.reason ?? "unknown",
      detail: sent.detail ?? "",
    });
    return Response.json(
      { error: "Envoi de l'email impossible pour le moment. Réessaie dans un instant." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  return Response.json(
    {
      sent: true,
      email: maskEmail(email),
      expiresInSeconds: Number(issued.ttlSeconds ?? EMAIL_CODE_TTL_SECONDS),
      existing: reentry.existing,
      credits: reentry.credits,
      plan: reentry.plan,
      exhausted: reentry.exhausted,
      ...(emailDevEcho() ? { code } : {}),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
