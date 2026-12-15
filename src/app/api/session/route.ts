import { randomBytes } from "node:crypto";

import { z } from "zod";

import { getAccountStore } from "@/lib/accounts";
import { normalizeShortCode } from "@/lib/contracts/account";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const sessionSchema = z.object({
  code: z.string().trim().min(3).max(120).optional(),
  referral: z.string().trim().max(60).optional(),
  /** Short session ref shown on WhatsApp (e.g. IF654C). */
  shortRef: z.string().trim().min(4).max(12).optional(),
  /** WhatsApp number, checked against the identities linked to the account. */
  phone: z.string().trim().min(6).max(30).optional(),
  /** When true and no code is given, a new session code is generated. */
  create: z.boolean().optional(),
});

function digits(value: string): string {
  return value.replace(/\D/g, "");
}

/** Exact digits, or the national part when one side omits the country code. */
function phoneMatches(stored: string, typed: string): boolean {
  const a = digits(stored);
  const b = digits(typed);
  if (!a || !b) return false;
  if (a === b) return true;
  if (b.length >= 8 && a.endsWith(b)) return true;
  if (a.length >= 8 && b.endsWith(a)) return true;
  return false;
}

/** Resolves a short ref + the linked WhatsApp number to the full session code. */
async function resolveShortSession(input: {
  shortRef: string;
  phone: string;
}): Promise<{ code: string } | { error: string }> {
  const admin = getSupabaseAdmin();
  const { data: row } = await admin
    .from("account_codes")
    .select("code, account_id")
    .eq("short_code", normalizeShortCode(input.shortRef))
    .maybeSingle();

  if (!row) return { error: "Référence inconnue." };

  const { data: identities } = await admin
    .from("account_identities")
    .select("phone")
    .eq("account_id", row.account_id);

  const matched = ((identities ?? []) as Array<{ phone: string }>).some((identity) =>
    phoneMatches(identity.phone, input.phone),
  );
  if (!matched) return { error: "Numéro WhatsApp non lié à ce compte." };

  return { code: row.code as string };
}

/**
 * Opens (or creates) the account behind a session.
 * Accepted inputs:
 *   { shortRef, phone }  short WhatsApp ref + linked number (website login)
 *   { code }             full CONNECT code (bot / legacy clients)
 *   { create: true }     new session code
 * Returns the short ref the person sends to Sahbi on WhatsApp.
 */
export async function POST(request: Request): Promise<Response> {
  const limited = rateLimit(`session:${clientKey(request)}`, { limit: 12, windowMs: 60_000 });
  if (!limited.allowed) return rateLimitResponse(limited);

  try {
    const body = sessionSchema.parse(await request.json());

    let code = body.code;
    if (!code && body.shortRef && body.phone) {
      const resolved = await resolveShortSession({
        shortRef: body.shortRef,
        phone: body.phone,
      });
      if ("error" in resolved) {
        return Response.json({ error: resolved.error }, { status: 401 });
      }
      code = resolved.code;
    }
    code ??= body.create ? `CONNECT:${randomBytes(16).toString("hex")}` : undefined;
    if (!code) {
      return Response.json({ error: "Code de session manquant." }, { status: 400 });
    }

    const { summary, created } = await (
      await getAccountStore()
    ).openSession({ code, referral: body.referral });
    const primary = summary.account.codes[0] ?? code;

    return Response.json({
      code: primary,
      shortCode: summary.account.refs[primary] ?? null,
      credits: summary.account.credits,
      created,
    });
  } catch (error) {
    const message =
      error instanceof z.ZodError
        ? "Code de session invalide."
        : error instanceof Error
          ? error.message
          : "Erreur inconnue.";
    return Response.json({ error: message }, { status: 400 });
  }
}
