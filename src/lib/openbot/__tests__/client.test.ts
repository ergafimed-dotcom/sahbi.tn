import { describe, expect, it, vi } from "vitest";

import { createOpenBotClient } from "@/lib/openbot/client";

function clientWith(responses: Response[]) {
  const fetchImpl = vi.fn(async () => responses.shift() ?? new Response("{}", { status: 200 }));
  const sleep = vi.fn(async () => {});
  const client = createOpenBotClient({
    baseUrl: "http://openbot.test",
    token: "t",
    agentId: "agent-1",
    fetchImpl: fetchImpl as unknown as typeof fetch,
    sleep,
    clearRetries: 3,
    clearRetryDelayMs: 10,
  });
  return { client, fetchImpl, sleep };
}

function busy(): Response {
  return new Response(
    JSON.stringify({ error: "Wait for the active turn and queue to finish before starting a new chat." }),
    { status: 409 },
  );
}

describe("clearContext", () => {
  it("retries while the agent is busy, then succeeds", async () => {
    const { client, fetchImpl, sleep } = clientWith([busy(), new Response("{}", { status: 200 })]);

    await client.clearContext();

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(10);
  });

  it("gives up after the configured retries", async () => {
    const { client, fetchImpl } = clientWith([busy(), busy(), busy()]);

    await expect(client.clearContext()).rejects.toThrow(/409/);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("does not retry other errors", async () => {
    const { client, fetchImpl, sleep } = clientWith([
      new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
    ]);

    await expect(client.clearContext()).rejects.toThrow(/401/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});
