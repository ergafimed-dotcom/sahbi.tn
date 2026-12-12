import { getAccountStore } from "@/lib/accounts";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Resolves a short session ref (IF654C) to its full CONNECT code.
 * Used by the assistant when a person sends "ref IF654C" on WhatsApp.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ ref: string }> },
): Promise<Response> {
  const limited = rateLimit(`ref:${clientKey(request)}`, { limit: 10, windowMs: 60_000 });
  if (!limited.allowed) return rateLimitResponse(limited);

  const { ref } = await params;
  try {
    const resolved = await (await getAccountStore()).resolveShortCode(ref);
    if (!resolved) {
      return Response.json({ error: "Référence inconnue." }, { status: 404 });
    }
    return Response.json(resolved);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur inconnue.";
    return Response.json({ error: message }, { status: 400 });
  }
}
