/**
 * Invitation form endpoint.
 *
 * Validates the card, then mints (or returns) the person’s
 * SAHBI-XXXXXX invitation code through `create_invitation_request`
 * (0022/0037). This father code hosts the 4 child slots and is also the
 * WhatsApp activation code; WA.ME-REF-XXXXXX is conversion only.
 */

import { z } from "zod";

import { getSupabaseAdmin } from "@/lib/supabase/client";
import { logger } from "@/lib/logger";
import { normalizePhone, phoneMatches } from "@/lib/phone";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { reentryState } from "@/lib/site-chat";
import { GOVERNORATES, HELP_AREAS } from "@/lib/tunisia";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const invitationSchema = z.object({
  firstName: z.string().trim().min(2).max(80),
  lastName: z.string().trim().min(2).max(80),
  email: z
    .string()
    .trim()
    .max(160)
    .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, "Email invalide."),
  helpArea: z
    .string()
    .trim()
    .refine((value) => HELP_AREAS.some((area) => area.fr === value), "Domaine d’aide inconnu."),
  governorate: z
    .string()
    .trim()
    .refine(
      (value) => GOVERNORATES.some((governorate) => governorate.fr === value),
      "Gouvernorat inconnu.",
    ),
  whatsapp: z
    .string()
    .trim()
    .min(8)
    .max(30)
    .regex(/^[+0-9 ().-]+$/, "Numéro WhatsApp invalide."),
  acceptedTerms: z.literal(true),
});

interface InvitationRow {
  invite_code: string;
  first_name: string;
  last_name: string;
  created_at: string;
}

export async function POST(request: Request): Promise<Response> {
  const limited = rateLimit(`inviter:${clientKey(request)}`, {
    limit: 8,
    windowMs: 60_000,
  });
  if (!limited.allowed) return rateLimitResponse(limited);

  const body = await request.json().catch(() => null);
  const parsed = invitationSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Requête invalide.", issues: parsed.error.issues.map((issue) => issue.message) },
      { status: 400 },
    );
  }

  // Store E.164 (+216 by default): the bot links the form row to the
  // account by matching this number against the WhatsApp sender.
  const phone = normalizePhone(parsed.data.whatsapp);
  if (!phone.ok) {
    return Response.json(
      { error: "Requête invalide.", issues: ["Numéro WhatsApp invalide."] },
      { status: 400 },
    );
  }

  // One unified re-entry check BEFORE minting anything: a number that already
  // owns an account gets its original code and its real balance (with the
  // exhausted state), never a second code. Matching is tolerant because
  // identities were stored as +216…, 216… or the national part.
  const admin = getSupabaseAdmin();
  const digits = phone.e164.replace(/\D/g, "");
  let existingAccount: {
    referral_code?: string | null;
    credits?: number | null;
    plan?: string | null;
  } | null = null;
  try {
    const { data: identities, error } = await admin
      .from("account_identities")
      .select("phone,account_id")
      .ilike("phone", `%${digits.slice(-8)}`)
      .limit(20);
    if (error) throw new Error(error.message);
    const match = ((identities ?? []) as Array<{ phone: string; account_id: string }>).find(
      (row) => phoneMatches(row.phone, digits),
    );
    if (match) {
      const { data: account, error: accountError } = await admin
        .from("accounts")
        .select("referral_code,credits,plan")
        .eq("id", match.account_id)
        .maybeSingle();
      if (accountError) throw new Error(accountError.message);
      existingAccount =
        (account as {
          referral_code?: string | null;
          credits?: number | null;
          plan?: string | null;
        } | null) ?? null;
    }
  } catch (error) {
    logger.error("inviter.reentry_lookup_failed", {
      message: error instanceof Error ? error.message : "unknown",
    });
    // Fail closed: never mint a code when the identity check itself failed.
    return Response.json(
      { error: "Impossible de vérifier ce numéro maintenant. Réessaie." },
      { status: 503 },
    );
  }

  if (existingAccount) {
    const state = reentryState(existingAccount);
    const code = existingAccount.referral_code ?? "";
    logger.info("inviter.existing_account", {
      exhausted: state.exhausted,
      hasCode: code.length > 0,
    });
    return Response.json(
      {
        created: false,
        existing: true,
        exhausted: state.exhausted,
        credits: state.credits,
        plan: state.plan,
        request: {
          inviteCode: code,
          firstName: parsed.data.firstName,
          lastName: parsed.data.lastName,
          createdAt: new Date().toISOString(),
        },
      },
      { headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const { data, error } = await getSupabaseAdmin().rpc("create_invitation_request", {
      p_first_name: parsed.data.firstName,
      p_last_name: parsed.data.lastName,
      p_email: parsed.data.email,
      p_help_area: parsed.data.helpArea,
      p_governorate: parsed.data.governorate,
      p_whatsapp: phone.e164,
      p_accepted_terms: parsed.data.acceptedTerms,
    });
    if (error) throw new Error(error.message);

    const result = data as { created: boolean; request: InvitationRow };
    if (!result?.request?.invite_code) throw new Error("Réponse invalide.");

    return Response.json({
      created: result.created,
      request: {
        inviteCode: result.request.invite_code,
        firstName: result.request.first_name,
        lastName: result.request.last_name,
        createdAt: result.request.created_at,
      },
    });
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Impossible de créer le code maintenant.",
      },
      { status: 503 },
    );
  }
}
