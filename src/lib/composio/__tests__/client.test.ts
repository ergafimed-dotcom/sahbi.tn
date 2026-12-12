import { describe, expect, it, vi } from "vitest";

import {
  createConnectLink,
  createSession,
  deleteConnectedAccount,
  executeSessionTool,
  listConnectedAccounts,
  listSessionTools,
  updateSessionToolkits,
} from "@/lib/composio/client";

function fetchQueue(responses: Response[]) {
  return vi.fn(async () => responses.shift() ?? new Response("{}", { status: 200 }));
}

describe("Composio client", () => {
  it("creates a per-user session with the project key", async () => {
    const fetchImpl = fetchQueue([
      new Response(JSON.stringify({ session_id: "sess-1" }), { status: 200 }),
    ]);

    const sessionId = await createSession({
      apiKey: "key",
      userId: "user-uuid",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(sessionId).toBe("sess-1");
    const [url, init] = fetchImpl.mock.calls[0] as unknown[];
    expect(String(url)).toBe("https://backend.composio.dev/api/v3.1/tool_router/session");
    expect((init as RequestInit).headers).toMatchObject({ "x-api-key": "key" });
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      user_id: "user-uuid",
      manage_connections: { enable: true },
    });
  });

  it("rejects a session response without id", async () => {
    const fetchImpl = fetchQueue([new Response("{}", { status: 200 })]);
    await expect(
      createSession({ apiKey: "key", userId: "u", fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toThrow(/session id/);
  });

  it("creates a connect link for one toolkit", async () => {
    const fetchImpl = fetchQueue([
      new Response(JSON.stringify({ redirect_url: "https://connect.composio.dev/link/ln_1" }), {
        status: 200,
      }),
    ]);

    const url = await createConnectLink({
      apiKey: "key",
      sessionId: "sess-1",
      toolkit: "gmail",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(url).toBe("https://connect.composio.dev/link/ln_1");
    const [requestUrl, init] = fetchImpl.mock.calls[0] as unknown[];
    expect(String(requestUrl)).toContain("/tool_router/session/sess-1/link");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ toolkit: "gmail" });
  });

  it("lists and normalizes session tools", async () => {
    const fetchImpl = fetchQueue([
      new Response(
        JSON.stringify({
          items: [
            { slug: "GMAIL_FETCH_EMAILS", description: "Fetch emails" },
            { description: "no slug" },
          ],
        }),
        { status: 200 },
      ),
    ]);

    const tools = await listSessionTools({
      apiKey: "key",
      sessionId: "sess-1",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(tools).toEqual([{ slug: "GMAIL_FETCH_EMAILS", description: "Fetch emails" }]);
  });

  it("enables toolkits on the session with a PATCH allowlist", async () => {
    const fetchImpl = fetchQueue([new Response("{}", { status: 200 })]);
    await updateSessionToolkits({
      apiKey: "key",
      sessionId: "sess-1",
      toolkits: ["gmail", "canva"],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown[];
    expect(String(url)).toContain("/tool_router/session/sess-1");
    expect((init as RequestInit).method).toBe("PATCH");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      toolkits: { enable: ["gmail", "canva"] },
    });
  });

  it("follows next_cursor when a session has several tool pages", async () => {
    const fetchImpl = fetchQueue([
      new Response(
        JSON.stringify({ items: [{ slug: "GMAIL_FETCH_EMAILS" }], next_cursor: "c2" }),
        { status: 200 },
      ),
      new Response(JSON.stringify({ items: [{ slug: "CANVA_CREATE_DESIGN" }] }), { status: 200 }),
    ]);
    const tools = await listSessionTools({
      apiKey: "key",
      sessionId: "sess-1",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(tools.map((tool) => tool.slug)).toEqual(["GMAIL_FETCH_EMAILS", "CANVA_CREATE_DESIGN"]);
    expect(fetchImpl.mock.calls.length).toBe(2);
  });

  it("lists connected accounts as the authoritative link truth", async () => {
    const fetchImpl = fetchQueue([
      new Response(
        JSON.stringify({
          items: [
            { id: "ca_1", user_id: "u1", status: "ACTIVE", toolkit: { slug: "gmail" } },
            { id: "ca_2", user_id: "u1", status: "EXPIRED", toolkit: { slug: "canva" } },
            { status: "ACTIVE", toolkit: { slug: "slack" } },
          ],
        }),
        { status: 200 },
      ),
    ]);

    const accounts = await listConnectedAccounts({
      apiKey: "key",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(accounts).toEqual([
      { id: "ca_1", userId: "u1", toolkit: "gmail", status: "ACTIVE" },
      { id: "ca_2", userId: "u1", toolkit: "canva", status: "EXPIRED" },
    ]);
    const [url] = fetchImpl.mock.calls[0] as unknown[];
    expect(String(url)).toContain("/connected_accounts");
  });

  it("revokes a connected account by id", async () => {
    const fetchImpl = fetchQueue([new Response("{}", { status: 200 })]);
    await deleteConnectedAccount({
      apiKey: "key",
      connectedAccountId: "ca_1",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown[];
    expect(String(url)).toBe(
      "https://backend.composio.dev/api/v3.1/connected_accounts/ca_1",
    );
    expect((init as RequestInit).method).toBe("DELETE");
    expect((init as RequestInit).headers).toMatchObject({ "x-api-key": "key" });
  });

  it("executes a tool inside the session", async () => {
    const fetchImpl = fetchQueue([
      new Response(JSON.stringify({ data: { ok: true } }), { status: 200 }),
    ]);

    const result = await executeSessionTool({
      apiKey: "key",
      sessionId: "sess-1",
      toolSlug: "GMAIL_FETCH_EMAILS",
      args: { limit: 3 },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result).toEqual({ data: { ok: true } });
    const [url, init] = fetchImpl.mock.calls[0] as unknown[];
    expect(String(url)).toContain("/tool_router/session/sess-1/execute");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      tool_slug: "GMAIL_FETCH_EMAILS",
      arguments: { limit: 3 },
    });
  });

  it("propagates API errors", async () => {
    const fetchImpl = fetchQueue([new Response("bad key", { status: 401 })]);
    await expect(
      createSession({ apiKey: "k", userId: "u", fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toThrow(/401/);
  });
});
