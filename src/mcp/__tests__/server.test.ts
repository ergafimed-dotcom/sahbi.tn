import { describe, expect, it } from "vitest";

import { handleMcpMessage } from "@/mcp/server";

describe("Sahbi MCP server", () => {
  it("answers initialize with the requested protocol version", async () => {
    const response = await handleMcpMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test" } },
    });
    expect(response).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "sahbi-mcp" },
      },
    });
  });

  it("lists every Sahbi tool", async () => {
    const response = await handleMcpMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    const names = (
      response as { result: { tools: Array<{ name: string }> } }
    ).result.tools.map((tool) => tool.name);
    expect(names).toEqual([
      "sahbi_get_user_context",
      "sahbi_link_account",
      "sahbi_log_and_bill",
      "sahbi_memory_save",
      "sahbi_memory_search",
      "sahbi_task_create",
      "sahbi_recurring_list",
      "sahbi_recurring_cancel",
      "sahbi_task_list",
      "sahbi_task_complete",
      "sahbi_task_snooze",
      "sahbi_app_connect",
      "sahbi_app_list_tools",
      "sahbi_app_execute",
      "sahbi_web_search",
      "sahbi_web_extract",
      "sahbi_app_status",
      "sahbi_page_publish",
      "sahbi_dashboard_link",
      "sahbi_page_list",
      "sahbi_page_delete",
    ]);
  });

  it("ignores notifications and rejects unknown requests", async () => {
    expect(
      await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }),
    ).toBeNull();

    const response = await handleMcpMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "does/not/exist",
    });
    expect(response).toMatchObject({ id: 3, error: { code: -32601 } });
  });
});
