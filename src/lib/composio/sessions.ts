/**
 * Per-user Composio sessions stored in Supabase.
 *
 * The session id is the isolation boundary: it is created for one users.id
 * and every tool call runs inside it. A stale session is dropped and
 * recreated once on failure.
 */

import { SERVER_ENV } from "@/lib/contracts/env";
import { getServerEnv } from "@/lib/env/server";
import { getSupabaseAdmin } from "@/lib/supabase/client";

import {
  createConnectLink,
  createSession,
  deleteConnectedAccount,
  executeSessionTool,
  listConnectedAccounts,
  listSessionTools,
  updateSessionToolkits,
  type ComposioConnectedAccount,
  type ComposioToolSummary,
} from "./client";
import { ALL_TOOLKITS } from "./catalog";

function apiKey(): string {
  const key = getServerEnv()[SERVER_ENV.composioApiKey];
  if (!key) {
    throw new Error("Composio n'est pas configuré : ajoute COMPOSIO_API_KEY dans .env.local.");
  }
  return key;
}

async function dropSession(userId: string): Promise<void> {
  await getSupabaseAdmin().from("composio_sessions").delete().eq("user_id", userId);
}

/** Reuses this user's session, creating one when missing. */
export async function getOrCreateSession(userId: string): Promise<string> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("composio_sessions")
    .select("session_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (data) return (data as { session_id: string }).session_id;

  const sessionId = await createSession({ apiKey: apiKey(), userId });
  const saved = await supabase
    .from("composio_sessions")
    .upsert({ user_id: userId, session_id: sessionId, updated_at: new Date().toISOString() });
  if (saved.error) throw new Error(saved.error.message);
  return sessionId;
}

/** Runs `work` in the user's session, recreating it once if it went stale. */
async function withSession<T>(userId: string, work: (sessionId: string) => Promise<T>): Promise<T> {
  const sessionId = await getOrCreateSession(userId);
  try {
    return await work(sessionId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Only a genuinely dead session is recreated: recreating on any error
    // that merely mentions "session" used to invalidate live connect links.
    if (!/\(404\)|session.{0,30}(not found|expired|invalid|does not exist)/i.test(message)) {
      throw error;
    }
    await dropSession(userId);
    const fresh = await getOrCreateSession(userId);
    return work(fresh);
  }
}

/**
 * Makes sure the session exposes the full Sahbi toolkit allowlist, so the
 * tools are callable by the agent after the user authorizes (a fresh
 * session only carries meta tools otherwise). Idempotent.
 */
async function ensureSessionToolkits(sessionId: string): Promise<void> {
  await updateSessionToolkits({ apiKey: apiKey(), sessionId, toolkits: ALL_TOOLKITS });
}

/** Connect Link for one toolkit, for this user only. */
export function connectAppToolkit(input: {
  userId: string;
  toolkit: string;
}): Promise<string> {
  return withSession(input.userId, async (sessionId) => {
    await ensureSessionToolkits(sessionId);
    return createConnectLink({ apiKey: apiKey(), sessionId, toolkit: input.toolkit });
  });
}

/**
 * Connected accounts that belong to THIS user, optionally one toolkit.
 * This is the truth used before claiming a link succeeded.
 */
export async function listUserConnectedAccounts(input: {
  userId: string;
  toolkit?: string;
}): Promise<ComposioConnectedAccount[]> {
  const accounts = await listConnectedAccounts({ apiKey: apiKey() });
  const toolkit = input.toolkit?.toLowerCase();
  return accounts.filter(
    (account) =>
      account.userId === input.userId && (!toolkit || account.toolkit === toolkit),
  );
}

/**
 * Revokes every connected account of one user at the provider. Called BEFORE
 * the local account rows are erased, so a failure keeps the request for a
 * later retry instead of losing the ids forever.
 */
export async function deleteUserConnectedAccounts(
  userId: string,
): Promise<{ deleted: number; failed: number }> {
  const accounts = (await listConnectedAccounts({ apiKey: apiKey() })).filter(
    (account) => account.userId === userId,
  );
  let deleted = 0;
  let failed = 0;
  for (const account of accounts) {
    try {
      await deleteConnectedAccount({
        apiKey: apiKey(),
        connectedAccountId: account.id,
      });
      deleted++;
    } catch {
      failed++;
    }
  }
  return { deleted, failed };
}

/** Tools available to this user's session, optionally filtered. */
export function listAppTools(input: {
  userId: string;
  toolkit?: string;
  query?: string;
}): Promise<ComposioToolSummary[]> {
  return withSession(input.userId, async (sessionId) => {
    await ensureSessionToolkits(sessionId);
    const tools = await listSessionTools({ apiKey: apiKey(), sessionId });
    const query = input.query?.toLowerCase() ?? "";
    const toolkit = input.toolkit?.toUpperCase();
    return tools.filter(
      (tool) =>
        (!toolkit || tool.slug.startsWith(`${toolkit}_`)) &&
        (!query ||
          tool.slug.toLowerCase().includes(query) ||
          tool.description.toLowerCase().includes(query)),
    );
  });
}

export interface AppSearchTool {
  slug: string;
  toolkit: string;
  description: string;
  inputSchema?: unknown;
}

export interface AppSearchSummary {
  connections: Array<{ toolkit: string; active: boolean }>;
  tools: AppSearchTool[];
}

interface SearchMetaRaw {
  data?: {
    toolkit_connection_statuses?: Array<{
      toolkit?: string;
      has_active_connection?: boolean;
    }>;
    tool_schemas?: Record<
      string,
      {
        toolkit?: string;
        tool_slug?: string;
        description?: string;
        input_schema?: unknown;
      }
    >;
  };
}

/** Trims Composio's search payload to what the agent actually needs. Pure. */
export function normalizeAppSearchResult(raw: unknown): AppSearchSummary {
  const data = (raw as SearchMetaRaw)?.data ?? {};
  const connections = (data.toolkit_connection_statuses ?? [])
    .filter((item) => typeof item.toolkit === "string")
    .map((item) => ({
      toolkit: item.toolkit as string,
      active: item.has_active_connection === true,
    }));
  const tools = Object.values(data.tool_schemas ?? {})
    .filter((item) => typeof item.tool_slug === "string")
    .map((item) => ({
      slug: item.tool_slug as string,
      toolkit: item.toolkit ?? "",
      description: (item.description ?? "").slice(0, 400),
      ...(item.input_schema ? { inputSchema: item.input_schema } : {}),
    }));
  return { connections, tools };
}

/**
 * Finds the right app tools for one use case inside THIS user's session
 * (COMPOSIO_SEARCH_TOOLS meta tool). Connection statuses are read from the
 * same authoritative payload.
 */
export function searchAppTools(input: {
  userId: string;
  query?: string;
  toolkit?: string;
}): Promise<AppSearchSummary> {
  return withSession(input.userId, async (sessionId) => {
    await ensureSessionToolkits(sessionId);
    const useCase = [input.toolkit, input.query ?? "common actions"]
      .filter(Boolean)
      .join(": ")
      .slice(0, 1024);
    const raw = await executeSessionTool({
      apiKey: apiKey(),
      sessionId,
      toolSlug: "COMPOSIO_SEARCH_TOOLS",
      args: { queries: [{ use_case: useCase }], session: { generate_id: true } },
    });
    return normalizeAppSearchResult(raw);
  });
}

/** Executes one tool as this user. Callers must have user confirmation. */
export function executeAppTool(input: {
  userId: string;
  toolSlug: string;
  args: Record<string, unknown>;
}): Promise<unknown> {
  return withSession(input.userId, async (sessionId) => {
    await ensureSessionToolkits(sessionId);
    return executeSessionTool({
      apiKey: apiKey(),
      sessionId,
      toolSlug: "COMPOSIO_MULTI_EXECUTE_TOOL",
      args: {
        tools: [{ tool_slug: input.toolSlug, arguments: input.args }],
        thought: "Execute the action the user explicitly asked for",
        sync_response_to_workbench: false,
        current_step: "EXECUTING_APP_ACTION",
      },
    });
  });
}
