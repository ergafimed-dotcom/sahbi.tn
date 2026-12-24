/**
 * Protected code inspection for the invite tree.
 *
 * Authorization: Bearer <SAHBI_MCP_SECRET> (or x-sahbi-mcp-secret),
 * same secret as /api/mcp and /api/admin/config.
 *
 * GET /api/codes/check?code=SAHBI-XXXXXX
 *  -> summarizeCode(): canHost (code_father_new), children, remaining,
 *     reward ledger. Aggregate only: never lists other people's codes.
 */

import { summarizeCode, type CodeRewardRow, type CodeTreeRow } from "@/lib/codes/summary";
import { getSupabaseAdmin } from "@/lib/supabase/client";
import { isMcpAuthorized } from "@/mcp/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_MAX_CHILDREN = 4;

export async function GET(request: Request): Promise<Response> {
  if (!isMcpAuthorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const code = (new URL(request.url).searchParams.get("code") ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9.-]{3,39}$/.test(code)) {
    return Response.json({ error: "code requis (SAHBI-XXXXXX)." }, { status: 400 });
  }

  try {
    const admin = getSupabaseAdmin();
    const [treeResult, rewardsResult, configResult] = await Promise.all([
      admin
        .from("invite_tree")
        .select("code,account_id,parent_code,origin,code_father_new,children_count")
        .eq("code", code)
        .maybeSingle(),
      admin
        .from("referral_rewards")
        .select("amount,status,created_at,qualified_at")
        .eq("referral_code", code)
        .order("created_at", { ascending: true }),
      admin
        .from("bot_config")
        .select("key,value")
        .eq("key", "weights.max_children_per_code")
        .maybeSingle(),
    ]);

    if (treeResult.error) throw new Error(treeResult.error.message);
    if (rewardsResult.error) throw new Error(rewardsResult.error.message);

    const maxChildren = Number.parseInt(
      (configResult.data as { value?: string } | null)?.value ?? "",
      10,
    );

    return Response.json(
      summarizeCode({
        code,
        tree: (treeResult.data as CodeTreeRow | null) ?? null,
        rewards: (rewardsResult.data as CodeRewardRow[] | null) ?? [],
        maxChildren: Number.isFinite(maxChildren) ? maxChildren : DEFAULT_MAX_CHILDREN,
      }),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Most likely cause before 0033 is applied: the table does not exist.
    return Response.json({ error: message }, { status: 503 });
  }
}
