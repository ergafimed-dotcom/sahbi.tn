/**
 * Live check of the unified brain against the real Gemini API and Supabase.
 * Skipped unless SAHBI_LIVE=1, so `npm test` stays offline and fast.
 *
 *   $env:SAHBI_LIVE="1"; npx vitest run src/brain/__tests__/live.test.ts
 */

import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { runBrainTurn } from "@/brain";
import { brainToolDeclarations, executeBrainTool } from "@/brain/tools";
import {
  createBackgroundExecutor,
  createSupabaseJobStore,
  runDueJobs,
} from "@/jobs";
import { trimMessagesPerUser } from "@/jobs/retention";
import { buildTurnContext } from "@/lib/context/builder";
import { createSupabaseContextStore } from "@/lib/context/supabase-store";
import { GEMINI_MODELS } from "@/lib/contracts/gemini";
import { getSupabaseAdmin } from "@/lib/supabase/client";
import { createSupabaseApprovalService } from "@/memory";

function loadEnvLocal(): void {
  if (process.env.SAHBI_LIVE !== "1") return;
  const file = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (!match) continue;
    const key = match[1]!;
    if (process.env[key] === undefined) process.env[key] = match[2]!.trim();
  }
}

loadEnvLocal();

describe.skipIf(process.env.SAHBI_LIVE !== "1")("live brain", () => {
  async function firstUser(): Promise<{ id: string; phone: string }> {
    const { data: user } = await getSupabaseAdmin()
      .from("users")
      .select("id,phone")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    expect(user?.phone).toBeTruthy();
    return { id: user!.id, phone: user!.phone };
  }

  it("answers a real account question through a real tool call", async () => {
    const user = await firstUser();

    const result = await runBrainTurn({
      model: GEMINI_MODELS.free,
      systemPrompt:
        "Tu es Sahbi, assistant tunisien. Réponds en darja tunisienne courte. " +
        "Utilise les outils réels pour toute donnée de compte; n'invente rien.",
      history: [],
      userMessage: `قداش عندي من crédit؟ رقمي ${user.phone}`,
      timeoutMs: 45_000,
      tools: brainToolDeclarations(),
      executeTool: (call) =>
        executeBrainTool({
          name: call.name,
          args: call.args,
          phone: user.phone,
          userId: user.id,
          traceId: "live-selftest",
        }),
    }).catch((error: unknown) => {
      console.error("brain error context:", JSON.stringify((error as { context?: unknown }).context));
      throw error;
    });

    console.log("live brain text:", result.text);
    console.log("live brain tools:", result.toolCalls.map((call) => call.name));
    expect(result.text.length).toBeGreaterThan(0);
  }, 90_000);

  it("logs a real action and resurfaces it in the next turn's context", async () => {
    const user = await firstUser();
    const title = `اختبار سجل الأفعال ${Date.now()}`;

    const outcome = await executeBrainTool({
      name: "sahbi_task_create",
      args: { title },
      phone: user.phone,
      userId: user.id,
      traceId: "live-ledger",
    });
    expect(outcome.isError).toBe(false);

    const context = await buildTurnContext({ store: createSupabaseContextStore(), userId: user.id });
    console.log("durable block:", context.durable);
    expect(context.durable).toContain(title);

    // Cleanup: the test task and its ledger row.
    const admin = getSupabaseAdmin();
    await admin.from("commitments").delete().eq("user_id", user.id).eq("title", title);
    await admin.from("action_logs").delete().eq("user_id", user.id).eq("trace_id", "live-ledger");
  }, 60_000);

  it("parks a sensitive action for approval instead of executing it", async () => {
    const user = await firstUser();
    const approvals = createSupabaseApprovalService();

    const outcome = await executeBrainTool({
      name: "sahbi_app_execute",
      args: { toolSlug: "GMAIL_SEND_EMAIL", arguments: { to: "nobody@example.com" } },
      phone: user.phone,
      userId: user.id,
      traceId: "live-approval",
    });

    expect(outcome.isError).toBe(false);
    expect(outcome.pendingApproval).toBeTruthy();
    const pending = await approvals.findPending(user.id);
    expect(pending?.approval_id).toBe(outcome.pendingApproval?.approvalId);

    const admin = getSupabaseAdmin();
    await approvals.resolve(user.id, pending!.approval_id, "rejected");
    await admin.from("action_logs").delete().eq("user_id", user.id).eq("trace_id", "live-approval");
  }, 60_000);

  it("executes a queued background job through the durable loop", async () => {
    const user = await firstUser();
    const admin = getSupabaseAdmin();
    const key = `live-queue-${Date.now()}`;
    const { data: inserted, error } = await admin
      .from("scheduled_jobs")
      .insert({
        user_id: user.id,
        kind: "messages_retention",
        run_at: new Date().toISOString(),
        idempotency_key: key,
        status: "pending",
        payload: {},
      })
      .select("id")
      .maybeSingle();
    expect(error).toBeNull();

    const summary = await runDueJobs({
      store: createSupabaseJobStore(),
      executor: createBackgroundExecutor({
        send: async () => {},
        trimMessages: async () => 0,
        getUserPhone: async () => null,
      }),
      now: new Date(Date.now() + 1000),
    });
    expect(summary.done).toBe(1);

    const { data: row } = await admin
      .from("scheduled_jobs")
      .select("status")
      .eq("id", inserted!.id)
      .maybeSingle();
    expect(row?.status).toBe("done");

    await admin.from("scheduled_jobs").delete().eq("id", inserted!.id);
  }, 60_000);

  it("keeps only the newest 30 messages per user", async () => {
    const { scanned, removed } = await trimMessagesPerUser();
    console.log("retention:", { scanned, removed });
    const admin = getSupabaseAdmin();
    const { data: users } = await admin.from("users").select("id");
    for (const user of users ?? []) {
      const { count } = await admin
        .from("messages")
        .select("*", { head: true, count: "exact" })
        .eq("user_id", user.id);
      expect(count ?? 0).toBeLessThanOrEqual(30);
    }
  }, 120_000);
});
