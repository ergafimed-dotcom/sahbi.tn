import { getAccountStore } from "@/lib/accounts";
import { getPublicEnv } from "@/lib/env/public";
import { clientKey, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * QR target: records the claim on the session (Supabase), then redirects to
 * WhatsApp with the short ref prefilled. This is what makes a QR scan visible
 * in the account database.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ ref: string }> },
): Promise<Response> {
  const limited = rateLimit(`r:${clientKey(request)}`, { limit: 10, windowMs: 60_000 });
  if (!limited.allowed) {
    return new Response("Trop de requêtes.", {
      status: 429,
      headers: { "retry-after": String(Math.max(1, Math.ceil(limited.retryAfterMs / 1000))) },
    });
  }

  const { ref } = await params;

  try {
    const claim = await (await getAccountStore()).claimShortCode(ref);
    if (!claim) return Response.redirect(new URL("/compte", request.url), 302);

    const digits = (getPublicEnv().whatsappNumber ?? "").replace(/\D/g, "");
    if (!digits) return Response.redirect(new URL("/compte", request.url), 302);

    const text = `Ahla ya Sahbi ! ref ${ref.toUpperCase()}`;
    return Response.redirect(
      `https://api.whatsapp.com/send/?phone=${digits}&text=${encodeURIComponent(text)}&type=phone_number&app_absent=0`,
      302,
    );
  } catch {
    return Response.redirect(new URL("/compte", request.url), 302);
  }
}
