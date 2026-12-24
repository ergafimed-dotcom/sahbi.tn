import { describe, expect, it } from "vitest";

import { extractComposioApproval } from "../approval";

describe("extractComposioApproval", () => {
  it("reads the normalised payload (toolSlug at the top)", () => {
    expect(
      extractComposioApproval({
        tool: "sahbi_app_execute",
        toolSlug: "GMAIL_SEND_EMAIL",
        arguments: { to: "a@b.c" },
      }),
    ).toEqual({ toolSlug: "GMAIL_SEND_EMAIL", args: { to: "a@b.c" } });
  });

  it("reads the raw model-arguments shape", () => {
    expect(
      extractComposioApproval({
        tool: "sahbi_app_execute",
        arguments: {
          toolSlug: "GMAIL_SEND_EMAIL",
          arguments: { to: "a@b.c", subject: "Hi" },
          confirm: true,
        },
      }),
    ).toEqual({ toolSlug: "GMAIL_SEND_EMAIL", args: { to: "a@b.c", subject: "Hi" } });
  });

  it("reads the legacy double-wrapped shape", () => {
    expect(
      extractComposioApproval({
        tool: "sahbi_app_execute",
        arguments: {
          arguments: {
            toolSlug: "GITHUB_GET_THE_AUTHENTICATED_USER",
            arguments: {},
            confirm: true,
          },
        },
      }),
    ).toEqual({ toolSlug: "GITHUB_GET_THE_AUTHENTICATED_USER", args: {} });
  });

  it("ignores non-Composio approvals and malformed payloads", () => {
    expect(extractComposioApproval({ tool: "sahbi_page_publish", toolSlug: "x" })).toBeNull();
    expect(extractComposioApproval({ tool: "sahbi_app_execute" })).toBeNull();
    expect(extractComposioApproval(null)).toBeNull();
  });
});
