import { randomBytes } from "node:crypto";

import { z } from "zod";

import { getAccountStore } from "@/lib/accounts";
import { normalizeShortCode } from "@/lib/contracts/account";
import { normalizePhone, phoneMatches } from "@/lib/phone";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { parseInvitationInput, reentryState } from "@/lib/site-chat";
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

/** E.164 when possible, otherwise the digits the person typed. */
function normalizedPhone(raw: string | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  const parsed = normalizePhone(value);
  return parsed.ok ? parsed.e164 : value.replace(/[^\d+]/g, "") || null;
}

/**
 * Account already linked to this number, if any. Only the balance and plan
 * leave this function: never a session code (a phone alone is not proof).
 */
async function findAccountByPhone(
  phone: string,
): Promise<{ credits?: number | null; plan?: string | null } | null> {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8) return null;
  const admin = getSupabaseAdmin();
  const { data: identities } = await admin
    .from("account_identities")
    .select("phone,account_id")
    .ilike("phone", `%${digits.slice(-8)}`)
    .limit(20);
  const match = ((identities ?? []) as Array<{ phone: string; account_id: string }>).find(
    (row) => phoneMatches(row.phone, digits),
  );
  if (!match) return null;

  const { data: account } = await admin
    .from("accounts")
    .select("credits,plan")
    .eq("id", match.account_id)
    .maybeSingle();
  return (
    (account as { credits?: number | null; plan?: string | null } | null) ?? {
      credits: 0,
      plan: "free",
    }
  );
}

/**
 * Opens (or creates) the account behind a session.
 * Accepted inputs:
 *   { shortRef, phone }  short WhatsApp ref + linked number (website login)
 *   { code }             full CONNECT code (bot / legacy clients)
 *   { create: true }     new session code
 * A known number without its ref is answered with its balance, never with a
 * fresh session code. Returns the short ref the person sends to Sahbi.
 */
export async function POST(request: Request): Promise<Response> {
  const limited = rateLimit(`session:${clientKey(request)}`, { limit: 12, windowMs: 60_000 });
  if (!limited.allowed) return rateLimitResponse(limited);

  try {
    const body = sessionSchema.parse(await request.json());

    // The invitation field carries a CODE, never a phone number: name the
    // mistake instead of an ambiguous "invalid".
    let referral: string | undefined;
    if (body.referral && body.referral.trim()) {
      const invitation = parseInvitationInput(body.referral);
      if (invitation.kind === "phone") {
        return Response.json(
          {
            error:
              "Le champ invitation attend un code SAHBI-XXXXXX, pas un numéro de téléphone.",
            field: "referral",
          },
          { status: 400 },
        );
      }
      if (invitation.kind !== "code") {
        return Response.json(
          { error: "Code d'invitation invalide. Format: SAHBI-XXXXXX.", field: "referral" },
          { status: 400 },
        );
      }
      referral = invitation.code;
    }

    const phone = normalizedPhone(body.phone);
    let code = body.code;

    if (!code && body.shortRef && phone) {
      const resolved = await resolveShortSession({
        shortRef: body.shortRef,
        phone,
      });
      if ("error" in resolved) {
        return Response.json({ error: resolved.error }, { status: 401 });
      }
      code = resolved.code;
    }

    // A known number without its WhatsApp ref must not mint a fresh account:
    // report the existing balance and ask for the ref instead.
    if (!code && phone && !body.shortRef) {
      const known = await findAccountByPhone(phone);
      if (known) {
        const state = reentryState(known);
        return Response.json(
          {
            error: "Ce numéro a déjà un compte. Entre ta réf WhatsApp pour le rouvrir.",
            existing: true,
            needsRef: true,
            credits: state.credits,
            plan: state.plan,
            exhausted: state.exhausted,
          },
          { status: 409, headers: { "cache-control": "no-store" } },
        );
      }
    }

    code ??= body.create ? `CONNECT:${randomBytes(16).toString("hex")}` : undefined;
    if (!code) {
      return Response.json({ error: "Code de session manquant." }, { status: 400 });
    }

    const { summary, created } = await (
      await getAccountStore()
    ).openSession({ code, ...(referral ? { referral } : {}) });
    const primary = summary.account.codes[0] ?? code;
    const credits = summary.account.credits;

    return Response.json({
      code: primary,
      shortCode: summary.account.refs[primary] ?? null,
      credits,
      plan: summary.account.plan ?? "free",
      exhausted: credits <= 0,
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
