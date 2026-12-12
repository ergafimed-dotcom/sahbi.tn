import { randomBytes } from "node:crypto";

import { z } from "zod";

import { getAccountStore } from "@/lib/accounts";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const sessionSchema = z.object({
  code: z.string().trim().min(3).max(120).optional(),
  referral: z.string().trim().max(60).optional(),
  /** When true and no code is given, a new session code is generated. */
  create: z.boolean().optional(),
});

/**
 * Opens (or creates) the account behind a CONNECT session code.
 * Returns the short ref the person sends to Sahbi on WhatsApp.
 */
export async function POST(request: Request): Promise<Response> {
  const limited = rateLimit(`session:${clientKey(request)}`, { limit: 20, windowMs: 60_000 });
  if (!limited.allowed) return rateLimitResponse(limited);

  try {
    const body = sessionSchema.parse(await request.json());
    const code = body.code ?? (body.create ? `CONNECT:${randomBytes(16).toString("hex")}` : null);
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
