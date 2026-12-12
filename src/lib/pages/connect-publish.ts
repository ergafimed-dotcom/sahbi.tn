/**
 * Publishes the branded app-connection page on agent.sahbi.tn and returns
 * its URL. The third-party connect URL stays inside the button target.
 */

import { createSupabaseMemoryService } from "@/memory";
import { getSupabaseAdmin } from "@/lib/supabase/client";

import { realLogoDataUri } from "./assets";
import { buildConnectPageHtml } from "./connect-page";
import { myPagesBaseUrl, publicPagesBaseUrl, publishPage } from "./publisher";

export async function publishConnectPage(input: {
  phone: string;
  provider: string;
  connectUrl: string;
}): Promise<string> {
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(input.phone);
  const { data: ident } = await getSupabaseAdmin()
    .from("account_identities")
    .select("primary_code")
    .eq("phone", input.phone)
    .maybeSingle();
  const accountCode = (ident as { primary_code?: string } | null)?.primary_code ?? user.id;

  const published = await publishPage({
    html: buildConnectPageHtml({
      provider: input.provider,
      connectUrl: input.connectUrl,
      logoDataUri: await realLogoDataUri(),
    }),
    kind: "page",
    accountCode,
    // The page carries a live connect URL: it must expire quickly.
    ttlSeconds: 15 * 60,
    baseUrl: publicPagesBaseUrl(),
    fallbackBaseUrl: myPagesBaseUrl(),
  });

  // Not tracked: this page expires in 15 minutes and must not become a dead
  // link in the user's project list.
  return published.url;
}
