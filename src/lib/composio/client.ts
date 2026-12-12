/**
 * Composio REST API v3.1 client (sessions, connect links, tool execution).
 *
 * Every call is scoped to ONE of our users through their session: the
 * user_id we pass is the Supabase users.id, so user A never reaches user B's
 * connected accounts. Server-only: the project API key never leaves the
 * backend.
 *
 * Docs: https://docs.composio.dev/reference/api-reference/tool-router
 */

export const COMPOSIO_API = "https://backend.composio.dev/api/v3.1";

type FetchLike = typeof fetch;

export interface ComposioToolSummary {
  slug: string;
  description: string;
}

async function request<T>(input: {
  url: string;
  apiKey: string;
  fetchImpl: FetchLike;
  method?: "GET" | "POST" | "PATCH";
  body?: unknown;
}): Promise<T> {
  const response = await input.fetchImpl(input.url, {
    method: input.method ?? "GET",
    headers: {
      "x-api-key": input.apiKey,
      ...(input.body ? { "content-type": "application/json" } : {}),
    },
    ...(input.body ? { body: JSON.stringify(input.body) } : {}),
  });
  const detail = await response.text().catch(() => "");
  if (!response.ok) {
    throw new Error(`Composio request failed (${response.status}): ${detail.slice(0, 200)}`);
  }
  try {
    return JSON.parse(detail) as T;
  } catch {
    throw new Error("Composio returned a non-JSON response.");
  }
}

/** Creates a session for one user; it scopes auth and execution. */
export async function createSession(input: {
  apiKey: string;
  userId: string;
  callbackUrl?: string;
  fetchImpl?: FetchLike;
}): Promise<string> {
  const data = await request<{ session_id?: string }>({
    url: `${COMPOSIO_API}/tool_router/session`,
    apiKey: input.apiKey,
    fetchImpl: input.fetchImpl ?? fetch,
    method: "POST",
    body: {
      user_id: input.userId,
      manage_connections: {
        enable: true,
        ...(input.callbackUrl ? { callback_url: input.callbackUrl } : {}),
      },
    },
  });
  if (!data.session_id) throw new Error("Composio did not return a session id.");
  return data.session_id;
}

/** Connect Link: the user opens it, signs in to the app and approves access. */
export async function createConnectLink(input: {
  apiKey: string;
  sessionId: string;
  toolkit: string;
  fetchImpl?: FetchLike;
}): Promise<string> {
  const data = await request<{ redirect_url?: string }>({
    url: `${COMPOSIO_API}/tool_router/session/${encodeURIComponent(input.sessionId)}/link`,
    apiKey: input.apiKey,
    fetchImpl: input.fetchImpl ?? fetch,
    method: "POST",
    body: { toolkit: input.toolkit },
  });
  if (!data.redirect_url) throw new Error("Composio did not return a redirect URL.");
  return data.redirect_url;
}

/**
 * Enables toolkits on this user's session so the agent can actually call
 * their tools (a fresh session only carries meta tools). The list is an
 * allowlist: always pass the full Sahbi set so one call never hides another.
 */
export async function updateSessionToolkits(input: {
  apiKey: string;
  sessionId: string;
  toolkits: readonly string[];
  fetchImpl?: FetchLike;
}): Promise<void> {
  await request<unknown>({
    url: `${COMPOSIO_API}/tool_router/session/${encodeURIComponent(input.sessionId)}`,
    apiKey: input.apiKey,
    fetchImpl: input.fetchImpl ?? fetch,
    method: "PATCH",
    body: { toolkits: { enable: [...input.toolkits] } },
  });
}

/** Tools available in this user's session (already auth-scoped), paginated. */
export async function listSessionTools(input: {
  apiKey: string;
  sessionId: string;
  limit?: number;
  fetchImpl?: FetchLike;
}): Promise<ComposioToolSummary[]> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const limit = input.limit ?? 500;
  const tools: ComposioToolSummary[] = [];
  let cursor: string | null = null;
  // Bounded: at most 5 pages, so a huge toolkit can never hang a request.
  for (let page = 0; page < 5; page++) {
    const query = new URLSearchParams({ limit: String(limit) });
    if (cursor) query.set("cursor", cursor);
    const data = await request<{
      items?: Array<{ slug?: string; description?: string }>;
      next_cursor?: string | null;
    }>({
      url: `${COMPOSIO_API}/tool_router/session/${encodeURIComponent(input.sessionId)}/tools?${query.toString()}`,
      apiKey: input.apiKey,
      fetchImpl,
    });
    tools.push(
      ...(data.items ?? [])
        .filter(
          (item): item is { slug: string; description?: string } => typeof item.slug === "string",
        )
        .map((item) => ({ slug: item.slug, description: (item.description ?? "").slice(0, 300) })),
    );
    cursor = data.next_cursor ?? null;
    if (!cursor) break;
  }
  return tools;
}

export interface ComposioConnectedAccount {
  /** Internal id, used only to revoke the connection. Never shown to users. */
  id: string;
  userId: string;
  toolkit: string;
  status: string;
}

interface ConnectedAccountsResponse {
  items?: Array<{
    id?: string;
    user_id?: string;
    status?: string;
    toolkit?: { slug?: string };
  }>;
}

/**
 * Connected accounts are the AUTHORITATIVE source for "did this user
 * really authorize this app": a session's tool list only contains meta
 * tools until toolkits are enabled, so it can never prove a connection.
 */
export async function listConnectedAccounts(input: {
  apiKey: string;
  fetchImpl?: FetchLike;
}): Promise<ComposioConnectedAccount[]> {
  const data = await request<ConnectedAccountsResponse>({
    url: `${COMPOSIO_API}/connected_accounts?limit=200`,
    apiKey: input.apiKey,
    fetchImpl: input.fetchImpl ?? fetch,
  });
  return (data.items ?? [])
    .filter(
      (item): item is {
        id: string;
        user_id: string;
        status: string;
        toolkit: { slug: string };
      } =>
        typeof item.id === "string" &&
        typeof item.user_id === "string" &&
        typeof item.status === "string" &&
        typeof item.toolkit?.slug === "string",
    )
    .map((item) => ({
      id: item.id,
      userId: item.user_id,
      toolkit: item.toolkit.slug,
      status: item.status,
    }));
}

/** Revokes one connected account at the provider (used on account deletion). */
export async function deleteConnectedAccount(input: {
  apiKey: string;
  connectedAccountId: string;
  fetchImpl?: FetchLike;
}): Promise<void> {
  const response = await (input.fetchImpl ?? fetch)(
    `${COMPOSIO_API}/connected_accounts/${encodeURIComponent(input.connectedAccountId)}`,
    {
      method: "DELETE",
      headers: { "x-api-key": input.apiKey },
    },
  );
  if (!response.ok && response.status !== 404) {
    throw new Error(`Composio account deletion failed (${response.status}).`);
  }
}

/** Toolkits of this user's session, with their live connection state. */
export async function listSessionToolkits(input: {
  apiKey: string;
  sessionId: string;
  fetchImpl?: FetchLike;
}): Promise<Array<{ slug: string; connected: boolean }>> {
  const data = await request<{
    items?: Array<{ slug?: string; connected_account?: { status?: string } | null }>;
  }>({
    url: `${COMPOSIO_API}/tool_router/session/${encodeURIComponent(input.sessionId)}/toolkits`,
    apiKey: input.apiKey,
    fetchImpl: input.fetchImpl ?? fetch,
  });
  return (data.items ?? [])
    .filter((item): item is { slug: string; connected_account?: { status?: string } | null } =>
      typeof item.slug === "string",
    )
    .map((item) => ({ slug: item.slug, connected: item.connected_account?.status === "ACTIVE" }));
}

/** Runs one tool inside the user's session (their account, their permissions). */
export async function executeSessionTool(input: {
  apiKey: string;
  sessionId: string;
  toolSlug: string;
  args: Record<string, unknown>;
  fetchImpl?: FetchLike;
}): Promise<unknown> {
  return request<unknown>({
    url: `${COMPOSIO_API}/tool_router/session/${encodeURIComponent(input.sessionId)}/execute`,
    apiKey: input.apiKey,
    fetchImpl: input.fetchImpl ?? fetch,
    method: "POST",
    body: { tool_slug: input.toolSlug, arguments: input.args },
  });
}
