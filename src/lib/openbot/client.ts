/**
 * Minimal client for OpenBot's local automation API.
 * Auth: Bearer token from %APPDATA%\OpenBot\automation\token.
 */

export interface OpenBotClient {
  /** Sends a message to one agent and resolves with its final text answer. */
  sendToAgent(input: { text: string; clientMessageId: string }): Promise<string>;
  /**
   * Starts a fresh chat on the agent. Used before every forwarded
   * WhatsApp message so one sender's conversation can never leak into
   * another sender's context.
   */
  clearContext(): Promise<void>;
}

export interface OpenBotClientOptions {
  baseUrl: string;
  token: string;
  agentId: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  timeoutMs?: number;
  /**
   * The agent accepts one turn at a time: clearing its chat while a previous
   * turn still runs answers 409. Retry that case instead of failing.
   */
  clearRetries?: number;
  clearRetryDelayMs?: number;
}

interface DeliveryReceipt {
  id?: string;
  recipientAgentId?: string;
  status?: string;
}

interface MessageReceipt {
  messageId?: string;
  deliveries?: DeliveryReceipt[];
}

interface DeliveryStatus {
  status?: string;
  answer?: string | null;
  error?: string | null;
}

const ENDED_FAILURE = new Set(["failed", "interrupted", "cancelled", "expired"]);

export function createOpenBotClient(options: OpenBotClientOptions): OpenBotClient {
  const {
    baseUrl,
    token,
    agentId,
    fetchImpl = fetch,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    pollIntervalMs = 2_000,
    timeoutMs = 60_000,
    clearRetries = 1,
    clearRetryDelayMs = 5_000,
  } = options;

  const root = baseUrl.replace(/\/+$/, "");
  const agentPath = `/v1/agents/${encodeURIComponent(agentId)}`;

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetchImpl(`${root}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        ...(init?.body ? { "content-type": "application/json" } : {}),
        ...init?.headers,
      },
    });

    const raw = await response.text();
    let payload: unknown = null;
    try {
      payload = raw ? JSON.parse(raw) : null;
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const reason =
        payload && typeof payload === "object" && "error" in payload
          ? String((payload as { error: unknown }).error)
          : raw || `HTTP ${response.status}`;
      throw new Error(`OpenBot request failed (${response.status}): ${reason}`);
    }
    return payload as T;
  }

  return {
    async clearContext() {
      for (let attempt = 0; ; attempt++) {
        try {
          await request(`${agentPath}/context/clear`, {
            method: "POST",
            body: JSON.stringify({}),
          });
          return;
        } catch (error) {
          const busy = error instanceof Error && error.message.includes("(409)");
          if (!busy || attempt >= clearRetries - 1) throw error;
          await sleep(clearRetryDelayMs);
        }
      }
    },

    async sendToAgent({ text, clientMessageId }) {
      const receipt = await request<MessageReceipt>(`${agentPath}/messages`, {
        method: "POST",
        body: JSON.stringify({ text, clientMessageId }),
      });

      const deliveries = receipt?.deliveries ?? [];
      const delivery =
        deliveries.find((item) => item.recipientAgentId === agentId) ?? deliveries[0];
      if (!delivery?.id) throw new Error("OpenBot did not queue the message.");

      const attempts = Math.max(1, Math.ceil(timeoutMs / pollIntervalMs));
      for (let attempt = 0; attempt < attempts; attempt++) {
        const status = await request<DeliveryStatus>(
          `${agentPath}/deliveries/${encodeURIComponent(delivery.id)}`,
        );

        if (status.status === "completed") return status.answer ?? "";
        if (status.status && ENDED_FAILURE.has(status.status)) {
          throw new Error(status.error ?? `OpenBot delivery ${status.status}.`);
        }

        if (attempt < attempts - 1) await sleep(pollIntervalMs);
      }

      throw new Error("OpenBot delivery timed out.");
    },
  };
}
