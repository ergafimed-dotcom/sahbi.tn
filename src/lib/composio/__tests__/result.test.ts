import { describe, expect, it } from "vitest";

import {
  appActionResultFailed,
  appDisplayName,
  appResultMessageId,
  isReadOnlyAppTool,
  requiresAppConfirmation,
  summarizeAppResult,
} from "@/lib/composio/result";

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

describe("read/write classification", () => {
  it("recognises read-only tools", () => {
    for (const slug of [
      "GMAIL_FETCH_EMAILS",
      "GMAIL_LIST_THREADS",
      "GMAIL_GET_PROFILE",
      "GITHUB_GET_THE_AUTHENTICATED_USER",
      "GITHUB_LIST_REPOSITORY_ISSUES",
      "NOTION_SEARCH",
      "GOOGLECALENDAR_EVENTS_LIST",
      "GOOGLEDRIVE_FILES_LIST",
      "SLACK_CONVERSATIONS_LIST",
      "OUTLOOK_LIST_MESSAGES",
    ]) {
      expect(isReadOnlyAppTool(slug), slug).toBe(true);
      expect(requiresAppConfirmation(slug), slug).toBe(false);
    }
  });

  it("keeps write/send/delete tools behind confirmation", () => {
    for (const slug of [
      "GMAIL_SEND_EMAIL",
      "GMAIL_DELETE_MESSAGE",
      "GMAIL_MODIFY_THREAD_LABELS",
      "GITHUB_CREATE_AN_ISSUE",
      "CANVA_CREATE_DESIGN",
      "GOOGLEDRIVE_UPLOAD_FILE",
      "SLACK_SEND_MESSAGE",
      "NOTION_CREATE_PAGE",
      "NOTION_APPEND_BLOCK_CHILDREN",
      "GITHUB_REREQUEST_CHECK_SUITE",
      "SLACK_CHAT_POST_MESSAGE",
      "SOME_UNKNOWN_ACTION",
    ]) {
      expect(isReadOnlyAppTool(slug), slug).toBe(false);
      expect(requiresAppConfirmation(slug), slug).toBe(true);
    }
  });

  it("maps tool slugs to friendly app names", () => {
    expect(appDisplayName("GMAIL_FETCH_EMAILS")).toBe("Gmail");
    expect(appDisplayName("GOOGLECALENDAR_EVENTS_LIST")).toBe("Google Calendar");
    expect(appDisplayName("GOOGLEDRIVE_FILES_LIST")).toBe("Google Drive");
    expect(appDisplayName("GITHUB_CREATE_AN_ISSUE")).toBe("GitHub");
  });
});

describe("summarizeAppResult", () => {
  it("turns a Gmail list into a short Arabic summary without JSON", () => {
    const gmail = {
      data: {
        results: [
          {
            response: {
              successful: true,
              data: {
                messages: [
                  {
                    subject: "فاتورة STEG",
                    from: "STEG <steg@example.tn>",
                    date: "2026-12-10T09:00:00.000Z",
                    snippet: "المبلغ 45 دينار وآخر أجل 20 ديسمبر",
                  },
                  {
                    subject: "موعد الطبيب",
                    from: "dr@example.tn",
                    date: "2026-12-11T14:30:00.000Z",
                  },
                ],
              },
            },
          },
        ],
      },
      error: null,
    };
    const summary = summarizeAppResult("GMAIL_FETCH_EMAILS", gmail);
    expect(summary.ok).toBe(true);
    expect(summary.text).toContain("لقيت 2 نتيجة في Gmail");
    expect(summary.text).toContain("فاتورة STEG");
    expect(summary.text).toContain("steg@example.tn");
    expect(summary.text).toContain("2026-12-10 09:00");
    expect(summary.text).toContain("المبلغ 45 دينار");
    expect(summary.text).not.toContain("{");
  });

  it("summarises a GitHub list and keeps useful links", () => {
    const repos = {
      data: {
        results: [
          {
            response: {
              successful: true,
              data: [
                {
                  name: "sahbi",
                  html_url: "https://github.com/example/sahbi",
                  description: "Assistant tunisien",
                },
              ],
            },
          },
        ],
      },
      error: null,
    };
    const summary = summarizeAppResult("GITHUB_LIST_REPOSITORIES", repos);
    expect(summary.ok).toBe(true);
    expect(summary.text).toContain("لقيت 1 نتيجة في GitHub");
    expect(summary.text).toContain("sahbi");
    expect(summary.text).toContain("https://github.com/example/sahbi");
  });

  it("reports a send success without dumping the raw payload", () => {
    const summary = summarizeAppResult("GMAIL_SEND_EMAIL", success);
    expect(summary.ok).toBe(true);
    expect(summary.text).toContain("تنفّذت العملية في Gmail");
    expect(summary.text).not.toContain("{");
    expect(summary.text).not.toContain("results");
  });

  it("humanises failures instead of showing JSON", () => {
    const failed = {
      data: {
        results: [
          {
            response: {
              successful: false,
              error: { message: "Invalid recipient address" },
            },
          },
        ],
      },
      error: null,
    };
    const summary = summarizeAppResult("GMAIL_SEND_EMAIL", failed);
    expect(summary.ok).toBe(false);
    expect(summary.text).toContain("Gmail");
    expect(summary.text).toContain("Invalid recipient address");
    expect(summary.text).not.toContain("{");
  });

  it("returns an empty-result sentence for a read with nothing found", () => {
    const summary = summarizeAppResult("GMAIL_FETCH_EMAILS", {
      data: { results: [{ response: { successful: true, data: { messages: [] } } }] },
      error: null,
    });
    expect(summary.ok).toBe(true);
    expect(summary.text).toBe("ما لقيتش نتائج في Gmail.");
  });
});
