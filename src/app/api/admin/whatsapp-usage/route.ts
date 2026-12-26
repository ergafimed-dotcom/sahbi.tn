/**
 * Monthly WhatsApp Service-message quota (Meta pricing).
 *
 * Protected like /api/admin/config (SAHBI_MCP_SECRET Bearer or x-sahbi-mcp-secret):
 *   GET /api/admin/whatsapp-usage
 *
 * Returns how many Service messages were delivered this month, how many were
 * free vs billed, and whether the 1000 free allowance is close or exhausted.
 */

import { isMcpAuthorized } from "@/mcp/auth";
import { readMonthlyServiceUsage } from "@/whatsapp/usage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  if (!isMcpAuthorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const usage = await readMonthlyServiceUsage();
    return Response.json(
      { ok: true, usage },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500, headers: { "cache-control": "no-store" } },
    );
  }
}
