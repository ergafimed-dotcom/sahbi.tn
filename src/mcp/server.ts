/**
 * Minimal stateless MCP server (JSON-RPC 2.0 over HTTP).
 *
 * Supported methods: initialize, notifications/initialized, ping, tools/list,
 * tools/call. Unknown notifications are ignored; unknown requests get -32601.
 */

import { TOOL_DEFINITIONS, callTool } from "./tools";
import type { JsonRpcFailure, JsonRpcResponse, JsonRpcSuccess } from "./types";

export const MCP_PROTOCOL_VERSION = "2025-06-18";
export const MCP_SERVER_INFO = { name: "sahbi-mcp", version: "0.1.0" } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function success(id: string | number | null, result: unknown): JsonRpcSuccess {
  return { jsonrpc: "2.0", id, result };
}

function failure(id: string | number | null, code: number, message: string): JsonRpcFailure {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

export async function handleMcpMessage(raw: unknown): Promise<JsonRpcResponse | null> {
  if (!isRecord(raw) || raw.jsonrpc !== "2.0" || typeof raw.method !== "string") {
    return failure(null, -32600, "Invalid Request");
  }

  const id =
    typeof raw.id === "string" || typeof raw.id === "number" ? raw.id : null;
  const isNotification = raw.id === undefined;
  const params = isRecord(raw.params) ? raw.params : {};

  switch (raw.method) {
    case "initialize": {
      const requested =
        typeof params.protocolVersion === "string"
          ? params.protocolVersion
          : MCP_PROTOCOL_VERSION;
      return success(id, {
        protocolVersion: requested,
        capabilities: { tools: {} },
        serverInfo: MCP_SERVER_INFO,
      });
    }

    case "notifications/initialized":
      return null;

    case "ping":
      return success(id, {});

    case "tools/list":
      return success(id, { tools: TOOL_DEFINITIONS });

    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : "";
      if (!name) return failure(id, -32602, "Tool name is required");
      return success(id, await callTool(name, params.arguments));
    }

    default:
      return isNotification ? null : failure(id, -32601, `Method not found: ${raw.method}`);
  }
}

/** Handles one message or a JSON-RPC batch; null means "nothing to answer". */
export async function handleMcpPayload(
  payload: unknown,
): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(payload)) {
    const results = (await Promise.all(payload.map(handleMcpMessage))).filter(
      (item): item is JsonRpcResponse => item !== null,
    );
    return results.length > 0 ? results : null;
  }
  return handleMcpMessage(payload);
}
