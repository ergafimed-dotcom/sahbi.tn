import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveAccountScope: vi.fn(),
  eraseCategory: vi.fn(),
  eraseAccount: vi.fn(),
}));

vi.mock("@/lib/account/erase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/account/erase")>();
  return {
    ...actual,
    resolveAccountScope: mocks.resolveAccountScope,
    eraseCategory: mocks.eraseCategory,
    eraseAccount: mocks.eraseAccount,
  };
});

import { POST as eraseData } from "@/app/api/account/erase/route";
import { POST as deleteAccount } from "@/app/api/account/delete/route";

function post(body: unknown): Request {
  return new Request("http://localhost/api/account", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.10" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/account/erase", () => {
  it("answers 401 for an unknown session code and deletes nothing", async () => {
    mocks.resolveAccountScope.mockResolvedValue(null);

    const response = await eraseData(post({ code: "CONNECT:unknown", category: "pages" }));

    expect(response.status).toBe(401);
    expect(mocks.eraseCategory).not.toHaveBeenCalled();
  });

  it("rejects a category outside the list before resolving anything", async () => {
    const response = await eraseData(post({ code: "CONNECT:x", category: "everything" }));

    expect(response.status).toBe(400);
    expect(mocks.resolveAccountScope).not.toHaveBeenCalled();
  });

  it("erases the requested category for the resolved scope", async () => {
    mocks.resolveAccountScope.mockResolvedValue({
      accountId: "acc-1",
      phones: ["+21620000001"],
      userIds: ["user-1"],
    });
    mocks.eraseCategory.mockResolvedValue({ scheduled_jobs: 4 });

    const response = await eraseData(post({ code: "CONNECT:x", category: "tasks" }));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, removed: { scheduled_jobs: 4 } });
    expect(mocks.eraseCategory).toHaveBeenCalledWith(
      { accountId: "acc-1", phones: ["+21620000001"], userIds: ["user-1"] },
      "tasks",
    );
  });
});

describe("POST /api/account/delete", () => {
  it("requires the explicit DELETE confirmation", async () => {
    const response = await deleteAccount(post({ code: "CONNECT:x", confirm: "yes" }));

    expect(response.status).toBe(400);
    expect(mocks.eraseAccount).not.toHaveBeenCalled();
  });

  it("answers 401 for an unknown session code", async () => {
    mocks.resolveAccountScope.mockResolvedValue(null);

    const response = await deleteAccount(post({ code: "CONNECT:unknown", confirm: "DELETE" }));

    expect(response.status).toBe(401);
    expect(mocks.eraseAccount).not.toHaveBeenCalled();
  });

  it("erases then reports the session as signed out", async () => {
    mocks.resolveAccountScope.mockResolvedValue({
      accountId: "acc-1",
      phones: ["+21620000001"],
      userIds: ["user-1"],
    });
    mocks.eraseAccount.mockResolvedValue({ pages: 1, kv: 1, composio: 0, finished: true });

    const response = await deleteAccount(post({ code: "CONNECT:x", confirm: "DELETE" }));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, signedOut: true, pages: 1 });
  });
});
