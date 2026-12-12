/**
 * GET /api/canva/connect — RETIRED.
 *
 * Canva used to be connected once, globally, into a single shared token
 * row. That broke per-user isolation on WhatsApp. Canva is now linked
 * PER USER through Composio: in WhatsApp, ask Sahbi to link Canva and
 * open the personal connect link it sends you.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return Response.json(
    {
      error:
        "Canva global connection retired. Link your own Canva account per user via Sahbi on WhatsApp (Composio).",
    },
    { status: 410 },
  );
}
