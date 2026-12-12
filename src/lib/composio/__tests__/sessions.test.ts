import { describe, expect, it } from "vitest";

import { normalizeAppSearchResult } from "../sessions";

describe("normalizeAppSearchResult", () => {
  it("keeps connection truth and the tool schemas the agent needs", () => {
    const summary = normalizeAppSearchResult({
      data: {
        toolkit_connection_statuses: [
          { toolkit: "gmail", has_active_connection: true },
          { toolkit: "canva", has_active_connection: false },
          { has_active_connection: true },
        ],
        tool_schemas: {
          GMAIL_SEND_EMAIL: {
            toolkit: "GMAIL",
            tool_slug: "GMAIL_SEND_EMAIL",
            description: "Sends an email",
            input_schema: { type: "object" },
          },
          INVALID: { toolkit: "GMAIL" },
        },
      },
    });

    expect(summary.connections).toEqual([
      { toolkit: "gmail", active: true },
      { toolkit: "canva", active: false },
    ]);
    expect(summary.tools).toEqual([
      {
        slug: "GMAIL_SEND_EMAIL",
        toolkit: "GMAIL",
        description: "Sends an email",
        inputSchema: { type: "object" },
      },
    ]);
  });

  it("survives an empty or malformed payload", () => {
    expect(normalizeAppSearchResult(null)).toEqual({ connections: [], tools: [] });
    expect(normalizeAppSearchResult({ data: {} })).toEqual({ connections: [], tools: [] });
  });
});
