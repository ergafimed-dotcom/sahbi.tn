import { describe, expect, it } from "vitest";

import { appActionResultFailed, appResultMessageId } from "@/lib/composio/result";

const success = {
  result_type: "completed",
  data: {
    results: [
      {
        response: {
          successful: true,
          data: { id: "msg-1", labelIds: ["SENT"] },
        },
        tool_slug: "GMAIL_SEND_EMAIL",
      },
    ],
    success_count: 1,
    error_count: 0,
  },
  error: null,
};

describe("appActionResultFailed", () => {
  it("does not treat error: null as a failure", () => {
    expect(appActionResultFailed(success)).toBe(false);
  });

  it("detects real failures", () => {
    expect(appActionResultFailed({ ...success, error: { message: "boom" } })).toBe(true);
    expect(
      appActionResultFailed({
        data: { results: [{ response: { successful: false } }], error: null },
        error: null,
      }),
    ).toBe(true);
    expect(appActionResultFailed(null)).toBe(true);
  });
});

describe("appResultMessageId", () => {
  it("reads the sent message id", () => {
    expect(appResultMessageId(success)).toBe("msg-1");
    expect(appResultMessageId({})).toBeNull();
  });
});
