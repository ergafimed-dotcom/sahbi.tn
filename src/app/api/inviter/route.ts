/**
 * Invitation form endpoint.
 *
 * Validates the card, then mints (or returns) the person’s SAHBI-XXXXXX code
 * through `create_invitation_request` (0022). The code is also the referral
 * code friends can use on WhatsApp once the inviter’s account is linked.
 */

import { z } from "zod";

import { getSupabaseAdmin } from "@/lib/supabase/client";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";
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

  try {
    const { data, error } = await getSupabaseAdmin().rpc("create_invitation_request", {
      p_first_name: parsed.data.firstName,
      p_last_name: parsed.data.lastName,
      p_email: parsed.data.email,
      p_help_area: parsed.data.helpArea,
      p_governorate: parsed.data.governorate,
      p_whatsapp: parsed.data.whatsapp,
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
