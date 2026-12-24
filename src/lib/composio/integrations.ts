/**
 * Per-user integration bookkeeping on top of Composio sessions.
 *
 * Identity chain (never cross it): WhatsApp phone -> account_identities
 * (account_id + primary_code for credits/bonus) and phone -> users.id
 * (Composio session owner). A provider is recorded in user_integrations
 * only after Composio reports an ACTIVE connected account for that
 * toolkit under this user's id and the user confirmed the connection.
 * The grant itself goes through the link_account_integration RPC: +35
 * exactly once. A session's tool list is NOT proof: it only carries
 * meta tools until toolkits are enabled.
 */

import { getSupabaseAdmin } from "@/lib/supabase/client";
import { createSupabaseMemoryService } from "@/memory";

import {
  INTEGRATION_LABELS,
  INTEGRATION_PROVIDERS,
  INTEGRATION_SERVICES,
  integrationLabel,
  isIntegrationProvider,
  TOOLKIT_BY_PROVIDER,
  type IntegrationProvider,
} from "./catalog";
import { listUserConnectedAccounts } from "./sessions";

export {
  INTEGRATION_LABELS,
  INTEGRATION_PROVIDERS,
  INTEGRATION_SERVICES,
  integrationLabel,
  isIntegrationProvider,
  TOOLKIT_BY_PROVIDER,
};
export type { IntegrationProvider };

export interface IntegrationLinkRequest {
  provider: IntegrationProvider;
  action: "link" | "confirm";
}

const PROVIDER_KEYWORDS: Record<IntegrationProvider, RegExp> = {
  gmail: /\bgmail\b|جي\s*مايل|جيميل/i,
  github: /\bgithub\b|غيت\s*هب|غithub/i,
  outlook: /\boutlook\b/i,
  notion: /\bnotion\b/i,
  canva: /\bcanva\b|كانفا/i,
  slack: /\bslack\b|سلاك/i,
  google_calendar: /google\s*calendar|التقويم/i,
  google_drive: /google\s*drive|\bdrive\b|درايف/i,
};

const CONFIRM_WORDS =
  /(تم|خلصت|كملت|ربطت|عملت|done|connected|linked|c'est fait|fait|(?:^|\s)(نعم|أيوه|ايوه)(?:\s|$)|^\s*(oui|yes)\b)/i;
const LINK_WORDS = /(اربط|ربط|link|connect|connecte|lié|lier|مربوط)/i;

/** A bare acknowledgement ("تم", "done"...) that needs the pending provider. */
const BARE_CONFIRM = /^\s*(تم|نعم|أيوه|ايوه|oui|ok|okay|done|yes|yep)\s*[.!]?\s*$/i;

/** The text talks about linking/checking a link, no provider named. */
const LINK_TOPIC = /(ربط|اربط|الربط|link|connect|connected|expired|منتهي|صلاحية)/i;

export function isBareConfirmation(text: string): boolean {
  return BARE_CONFIRM.test(text);
}

export function mentionsLinking(text: string): boolean {
  return LINK_TOPIC.test(text);
}

/**
 * Detects "link my Gmail", "are you linked to Canva?", "I finished linking
 * GitHub" in Arabic/French/English. Null when the text is not about
 * linking a known provider. Pure: unit-tested.
 */
export function parseIntegrationRequest(text: string): IntegrationLinkRequest | null {
  let provider: IntegrationProvider | null = null;
  for (const candidate of INTEGRATION_PROVIDERS) {
    if (PROVIDER_KEYWORDS[candidate].test(text)) {
      provider = candidate;
      break;
    }
  }
  if (!provider) return null;
  if (CONFIRM_WORDS.test(text)) return { provider, action: "confirm" };
  if (LINK_WORDS.test(text)) return { provider, action: "link" };
  return null;
}

export interface LinkedIntegration {
  provider: IntegrationProvider;
  createdAt: string;
}

/** Integrations already recorded for this phone's account. */
export async function listLinkedIntegrations(
  phone: string,
): Promise<LinkedIntegration[]> {
  const supabase = getSupabaseAdmin();
  const { data: ident } = await supabase
    .from("account_identities")
    .select("account_id")
    .eq("phone", phone)
    .maybeSingle();
  if (!ident) return [];
  const { data: rows } = await supabase
    .from("user_integrations")
    .select("provider,created_at")
    .eq("account_id", (ident as { account_id: string }).account_id)
    .eq("status", "linked")
    .order("created_at", { ascending: true });
  return (rows ?? [])
    .filter((row) => isIntegrationProvider(String((row as { provider: string }).provider)))
    .map((row) => ({
      provider: (row as { provider: IntegrationProvider }).provider,
      createdAt: String((row as { created_at: string }).created_at),
    }));
}

export type RecordVerifiedResult =
  | { linked: true; newlyLinked: boolean; createdAt: string }
  | {
      linked: false;
      reason: "no_account" | "no_user" | "not_connected" | "expired" | "composio_unavailable";
    };

/**
 * Records a verified connection. Truth check: Composio must report an
 * ACTIVE connected account for this toolkit under THIS user's id.
 * Missing identity rows are created through the normal account RPC first,
 * exactly like the agent's sahbi_link_account path. Grants +35 once.
 */
export async function recordVerifiedIntegration(input: {
  phone: string;
  provider: IntegrationProvider;
}): Promise<RecordVerifiedResult> {
  const supabase = getSupabaseAdmin();

  let { data: ident } = await supabase
    .from("account_identities")
    .select("account_id,primary_code")
    .eq("phone", input.phone)
    .maybeSingle();
  if (!ident) {
    // Fresh number: open (or reuse) its account, then read the identity.
    const { error } = await supabase.rpc("open_whatsapp_account", { p_phone: input.phone });
    if (error) return { linked: false, reason: "no_account" };
    ({ data: ident } = await supabase
      .from("account_identities")
      .select("account_id,primary_code")
      .eq("phone", input.phone)
      .maybeSingle());
  }
  if (!ident) return { linked: false, reason: "no_account" };
  const identity = ident as { account_id: string; primary_code: string };

  // The Composio session belongs to the Supabase users row (created here
  // when this number never chatted through the memory service yet).
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(input.phone);
  const userId = user.id;

  let accounts: Awaited<ReturnType<typeof listUserConnectedAccounts>>;
  try {
    accounts = await listUserConnectedAccounts({
      userId,
      toolkit: TOOLKIT_BY_PROVIDER[input.provider],
    });
  } catch {
    return { linked: false, reason: "composio_unavailable" };
  }
  const active = accounts.some((account) => account.status === "ACTIVE");
  if (!active) {
    return {
      linked: false,
      reason: accounts.length > 0 ? "expired" : "not_connected",
    };
  }

  const { data: existing } = await supabase
    .from("user_integrations")
    .select("created_at")
    .eq("account_id", identity.account_id)
    .eq("provider", input.provider)
    .eq("status", "linked")
    .maybeSingle();
  if (existing) {
    return {
      linked: true,
      newlyLinked: false,
      createdAt: String((existing as { created_at: string }).created_at),
    };
  }

  const { error } = await supabase.rpc("link_account_integration", {
    p_code: identity.primary_code,
    p_provider: input.provider,
    p_subject: `composio:${userId}:${input.provider}`,
  });
  if (error) throw new Error(error.message);

  const { data: after } = await supabase
    .from("user_integrations")
    .select("created_at")
    .eq("account_id", identity.account_id)
    .eq("provider", input.provider)
    .maybeSingle();
  return {
    linked: true,
    newlyLinked: true,
    createdAt: after ? String((after as { created_at: string }).created_at) : new Date().toISOString(),
  };
}
