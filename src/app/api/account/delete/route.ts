import { z } from "zod";

import { eraseAccount, resolveAccountScope } from "@/lib/account/erase";
import { logger } from "@/lib/logger";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Danger Zone: immediate, irreversible account deletion.
 * The explicit `confirm: "DELETE"` is required, so a stray click or an old
 * cached page can never erase an account by itself.
 */
const bodySchema = z.object({
  code: z.string().trim().min(3).max(200),
  confirm: z.literal("DELETE"),
});

export async function POST(request: Request): Promise<Response> {
  const limited = rateLimit(`account-delete:${clientKey(request)}`, {
    limit: 5,
    windowMs: 60_000,
  });
  if (!limited.allowed) return rateLimitResponse(limited);

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return Response.json(
      { error: "Confirmation explicite requise (DELETE)." },
      { status: 400 },
    );
  }

  try {
    const scope = await resolveAccountScope(body.code);
    if (!scope) return Response.json({ error: "Session invalide." }, { status: 401 });

    const result = await eraseAccount(scope);
    logger.info("account.deleted", {
      account_id: scope.accountId,
      users: scope.userIds.length,
      ...result,
    });
    // The client clears its stored code and leaves: nothing of this account
    // resolves any more, so the "session" dies with it.
    return Response.json(
      { ok: true, signedOut: true, ...result },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur inconnue.";
    logger.error("account.delete_failed", { error: message });
    return Response.json({ error: message }, { status: 502 });
  }
}
