#!/usr/bin/env node
/**
 * Checks the OpenBot local automation API.
 *   node scripts/check-openbot-api.mjs           # list agents (read-only)
 *   node scripts/check-openbot-api.mjs --send    # send one test message
 */

process.loadEnvFile(".env.local");

const baseUrl = process.env.OPENBOT_LOCAL_URL;
const token = process.env.OPENBOT_LOCAL_TOKEN;
const agentId = process.env.OPENBOT_AGENT_ID;

if (!baseUrl || !token || !agentId) {
  console.error("OPENBOT_LOCAL_URL / OPENBOT_LOCAL_TOKEN / OPENBOT_AGENT_ID missing.");
  process.exit(2);
}

const root = baseUrl.replace(/\/+$/, "");
const headers = { authorization: `Bearer ${token}` };

const response = await fetch(`${root}/v1/agents`, { headers });
if (!response.ok) {
  console.error(`GET /v1/agents -> HTTP ${response.status}`);
  process.exit(1);
}
const payload = await response.json();
const agents = Array.isArray(payload) ? payload : [payload];
console.log("agents:", agents.map((agent) => `${agent.name} (${agent.id})`).join(", ") || "none");

if (process.argv.includes("--send")) {
  const { createOpenBotClient } = await import("../src/lib/openbot/client.ts");
  const client = createOpenBotClient({ baseUrl: root, token, agentId, timeoutMs: 120_000 });
  const answer = await client.sendToAgent({
    text: "Test technique du pont OpenBot. Réponds uniquement: OK",
    clientMessageId: `check-${Date.now()}`,
  });
  console.log("agent answer:", answer.slice(0, 500));
}
