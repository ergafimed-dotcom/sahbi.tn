/**
 * Pure summary behind GET /api/codes/check: what a hosting code looks like
 * in the invite tree, plus its reward ledger. No IO here so it is testable.
 */

export interface CodeTreeRow {
  code: string;
  account_id: string | null;
  parent_code: string | null;
  origin: string;
  code_father_new: boolean;
  children_count: number;
}

export interface CodeRewardRow {
  amount: number;
  status: string;
  created_at: string;
  qualified_at: string | null;
}

export interface CodeCheckSummary {
  code: string;
  /** The code is tracked in invite_tree. */
  known: boolean;
  /** code_father_new: TRUE = can still host children. */
  canHost: boolean;
  origin: string | null;
  parentCode: string | null;
  childrenCount: number;
  /** Children left before the quota completes (null when unknown). */
  remaining: number | null;
  /**
   * The code can be handed to a new user right now: tracked, linked to an
   * account, still hosting (code_father_new) and at least one slot left.
   */
  readyForNewUser: boolean;
  rewards: {
    total: number;
    qualified: number;
    pending: number;
    capped: number;
    /** Sum of the amounts actually paid (qualified only). */
    creditsPaid: number;
    lastAt: string | null;
  };
}

export function summarizeCode(input: {
  code: string;
  tree: CodeTreeRow | null;
  rewards: CodeRewardRow[];
  maxChildren: number;
}): CodeCheckSummary {
  const { code, tree, rewards, maxChildren } = input;
  const childrenCount = tree?.children_count ?? 0;
  const canHost = tree ? tree.code_father_new : true;
  const remaining = tree ? Math.max(maxChildren - childrenCount, 0) : null;
  const linkedAccount = tree !== null && tree.account_id !== null && tree.account_id !== "";
  const qualified = rewards.filter((reward) => reward.status === "qualified");

  return {
    code,
    known: tree !== null,
    canHost,
    origin: tree?.origin ?? null,
    parentCode: tree?.parent_code ?? null,
    childrenCount,
    remaining,
    readyForNewUser: linkedAccount && canHost && (remaining ?? 0) > 0,
    rewards: {
      total: rewards.length,
      qualified: qualified.length,
      pending: rewards.filter((reward) => reward.status === "pending").length,
      capped: rewards.filter((reward) => reward.status === "capped").length,
      creditsPaid: qualified.reduce((sum, reward) => sum + (reward.amount ?? 0), 0),
      lastAt: rewards.reduce<string | null>(
        (last, reward) => (!last || reward.created_at > last ? reward.created_at : last),
        null,
      ),
    },
  };
}
