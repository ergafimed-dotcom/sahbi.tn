/**
 * Manual credit administration (testing 5 then 0 credits, top-ups).
 *
 * Protected by SAHBI_MCP_SECRET, like the MCP endpoint:
 *   Authorization: Bearer <SAHBI_MCP_SECRET>
 *   (or the x-sahbi-mcp-secret header)
 *
 * POST { code, amount }            -> add/remove `amount` credits
 * POST { code, credits }           -> set the absolute balance
 * POST { code, amount, reason }    -> custom ledger label
 * GET  ?code=...                  -> current account summary
 */

import { z } from "zod";

import { getAccountStore } from "@/lib/accounts";
import { isMcpAuthorized } from "@/mcp/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const adjustSchema = z
  .object({
    code: z.string().trim().min(4).max(120),
    amount: z.number().int().optional(),
    credits: z.number().int().min(0).optional(),
    reason: z.string().trim().max(200).optional(),
  })
  .refine((value) => value.amount !== undefined || value.credits !== undefined, {
    message: "Donne `amount` (delta) ou `credits` (solde absolu).",
  });

function unauthorized(): Response {
  return Response.json({ error: "Unauthorized" }, { status: 401 });
}

export async function GET(request: Request): Promise<Response> {
  if (!isMcpAuthorized(request)) return unauthorized();

  const code = new URL(request.url).searchParams.get("code")?.trim() ?? "";
  if (code.length < 4) {
    return Response.json({ error: "Paramètre `code` requis." }, { status: 400 });
  }

  const summary = await (await getAccountStore()).get(code);
  if (!summary) return Response.json({ error: "Compte introuvable." }, { status: 404 });
  return Response.json(summary);
}

export async function POST(request: Request): Promise<Response> {
  if (!isMcpAuthorized(request)) return unauthorized();

  const body = await request.json().catch(() => null);
  const parsed = adjustSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Bad request", issues: parsed.error.issues.map((issue) => issue.message) },
      { status: 400 },
    );
  }

  try {
    const summary = await (await getAccountStore()).adjustCredits(parsed.data.code, {
      amount: parsed.data.amount,
      absoluteCredits: parsed.data.credits,
      reason: parsed.data.reason ?? "Ajustement admin",
    });
    return Response.json({ ok: true, account: summary.account });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 400 },
    );
  }
}
