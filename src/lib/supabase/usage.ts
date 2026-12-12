/**
 * Daily quota accounting backed by the atomic `increment_daily_usage` RPC.
 * `usageDate` is the Africa/Tunis calendar day (see src/lib/date.ts).
 */

import type { Plan, UsageDecision } from "@/lib/contracts/domain";
import { AppError } from "@/lib/contracts/errors";

import { getSupabaseAdmin } from "./client";

/**
 * Atomically reserves one message from today's quota.
 * The RPC returns the new count, or NULL when the limit is already reached.
 */
export async function incrementDailyUsage(input: {
  userId: string;
  plan: Plan;
  usageDate: string;
  limit: number;
}): Promise<UsageDecision> {
  const { data, error } = await getSupabaseAdmin().rpc("increment_daily_usage", {
    p_user_id: input.userId,
    p_usage_date: input.usageDate,
    p_limit: input.limit,
  });

  if (error) {
    throw new AppError("DB_ERROR", "Failed to increment daily usage.", {
      context: { rpc: "increment_daily_usage", code: error.code },
      cause: error,
    });
  }

  if (data === null) {
    // Rejected: the counter is at (or above) the limit. The RPC does not
    // return the stored count on rejection, so report the cap as the count.
    return {
      allowed: false,
      count: input.limit,
      limit: input.limit,
      plan: input.plan,
      usageDate: input.usageDate,
    };
  }

  if (typeof data !== "number") {
    throw new AppError("DB_ERROR", "Unexpected increment_daily_usage result.", {
      context: { rpc: "increment_daily_usage", resultType: typeof data },
    });
  }

  return {
    allowed: true,
    count: data,
    limit: input.limit,
    plan: input.plan,
    usageDate: input.usageDate,
  };
}
