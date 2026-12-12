/**
 * Sahbi MCP endpoint for OpenBot agents.
 * Auth: Authorization: Bearer <SAHBI_MCP_SECRET> (or x-sahbi-mcp-secret).
 */

import { handleMcpPayload, isMcpAuthorized, isMcpSecretConfigured } from "@/mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function rpcError(status: number, code: number, message: string): Response {
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code, message } },
    { status, headers: { "cache-control": "no-store" } },
  );
}

export async function POST(request: Request): Promise<Response> {
  if (!isMcpSecretConfigured()) {
    return rpcError(503, -32000, "SAHBI_MCP_SECRET is not configured on this server.");
  }
  if (!isMcpAuthorized(request)) {
    return rpcError(401, -32001, "Unauthorized");
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return rpcError(400, -32700, "Parse error");
  }

  const response = await handleMcpPayload(payload);
  if (response === null) return new Response(null, { status: 202 });

  return Response.json(response, { headers: { "cache-control": "no-store" } });
}

export function GET(): Response {
  return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}
