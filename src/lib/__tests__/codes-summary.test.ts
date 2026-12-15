import { describe, expect, it } from "vitest";

import { summarizeCode, type CodeRewardRow, type CodeTreeRow } from "@/lib/codes/summary";

const TREE: CodeTreeRow = {
  code: "SAHBI-8DBAA2",
  account_id: "e1eb98c6-eaba-431d-ad91-44a968af9fcb",
  parent_code: null,
  origin: "user",
  code_father_new: true,
  children_count: 3,
};

const REWARDS: CodeRewardRow[] = [
  {
    amount: 75,
    status: "qualified",
    created_at: "2026-12-10T09:43:35Z",
    qualified_at: "2026-12-10T09:43:35Z",
  },
  {
    amount: 25,
    status: "pending",
    created_at: "2026-12-14T19:41:53Z",
    qualified_at: null,
  },
  {
    amount: 25,
    status: "capped",
    created_at: "2026-12-15T08:00:00Z",
    qualified_at: null,
  },
];

describe("summarizeCode", () => {
  it("keeps an untracked code usable but not ready for a new user", () => {
    const summary = summarizeCode({ code: "SAHBI-ZZZZZZ", tree: null, rewards: [], maxChildren: 4 });
    expect(summary.known).toBe(false);
    expect(summary.canHost).toBe(true);
    expect(summary.remaining).toBeNull();
    expect(summary.childrenCount).toBe(0);
    expect(summary.readyForNewUser).toBe(false);
  });

  it("counts the remaining slots of a code that is still hosting", () => {
    const summary = summarizeCode({ code: TREE.code, tree: TREE, rewards: [], maxChildren: 4 });
    expect(summary.known).toBe(true);
    expect(summary.canHost).toBe(true);
    expect(summary.childrenCount).toBe(3);
    expect(summary.remaining).toBe(1);
    expect(summary.readyForNewUser).toBe(true);
  });

  it("is not ready when the tree row has no linked account", () => {
    const orphan: CodeTreeRow = { ...TREE, account_id: null };
    const summary = summarizeCode({ code: orphan.code, tree: orphan, rewards: [], maxChildren: 4 });
    expect(summary.readyForNewUser).toBe(false);
  });

  it("reports a completed code as unable to host and not ready", () => {
    const completed: CodeTreeRow = { ...TREE, code_father_new: false, children_count: 4 };
    const summary = summarizeCode({ code: completed.code, tree: completed, rewards: [], maxChildren: 4 });
    expect(summary.canHost).toBe(false);
    expect(summary.remaining).toBe(0);
    expect(summary.readyForNewUser).toBe(false);
  });

  it("summarizes the reward ledger without double counting", () => {
    const summary = summarizeCode({ code: TREE.code, tree: TREE, rewards: REWARDS, maxChildren: 4 });
    expect(summary.rewards.total).toBe(3);
    expect(summary.rewards.qualified).toBe(1);
    expect(summary.rewards.pending).toBe(1);
    expect(summary.rewards.capped).toBe(1);
    expect(summary.rewards.creditsPaid).toBe(75);
    expect(summary.rewards.lastAt).toBe("2026-12-15T08:00:00Z");
  });
});
