/**
 * GET /api/canva/callback — RETIRED (see ./connect/route.ts).
 * No global Canva token is ever exchanged or stored anymore.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return Response.json(
    {
      error:
        "Canva callback retired. Link your own Canva account per user via Sahbi on WhatsApp (Composio).",
    },
    { status: 410 },
  );
}
