import { z } from "zod";

import { ERASE_CATEGORIES, eraseCategory, resolveAccountScope } from "@/lib/account/erase";
import { logger } from "@/lib/logger";
import { clientKey, rateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Deletes one category of data for the account behind a session code.
 * Ownership comes from the code alone: the body never carries a user id.
 */
const bodySchema = z.object({
  code: z.string().trim().min(3).max(200),
  category: z.enum(ERASE_CATEGORIES),
});

export async function POST(request: Request): Promise<Response> {
  const limited = rateLimit(`account-data:${clientKey(request)}`, {
    limit: 10,
    windowMs: 60_000,
  });
  if (!limited.allowed) return rateLimitResponse(limited);

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return Response.json({ error: "Requête invalide." }, { status: 400 });
  }

  try {
    const scope = await resolveAccountScope(body.code);
    // Unknown code: the same answer whether it never existed or was deleted.
    if (!scope) return Response.json({ error: "Session invalide." }, { status: 401 });

    const removed = await eraseCategory(scope, body.category);
    logger.info("account.data_erased", {
      category: body.category,
      account_id: scope.accountId,
      users: scope.userIds.length,
      ...removed,
    });
    return Response.json(
      { ok: true, category: body.category, removed },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur inconnue.";
    logger.error("account.data_erase_failed", { category: body.category, error: message });
    return Response.json({ error: message }, { status: 502 });
  }
}
