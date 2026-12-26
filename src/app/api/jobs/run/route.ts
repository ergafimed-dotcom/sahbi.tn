/**
 * Protected durable-job tick.
 * Call it from a cron, a routine or manually:
 *   curl -H "Authorization: Bearer $SAHBI_MCP_SECRET" https://sahbi.tn/api/jobs/run
 */

import { createHash, timingSafeEqual } from "node:crypto";

import {
  createBackgroundExecutor,
  createFollowUpExecutor,
  createFollowUpScheduleNext,
  createFollowUpTargetReader,
  createRecurringExecutor,
  createReminderExecutor,
  createReminderSender,
  createSupabaseJobStore,
  enqueueRecurringOccurrence,
  followUpTickMinutes,
  normalizeRecurrenceRule,
  runDueJobs,
  trimMessagesPerUser,
  type DueJob,
} from "@/jobs";
import { runInitiativeSweep } from "@/initiatives/sweep";
import {
  loadInitiativeCandidates,
  recordInitiativeSent,
  tunisDay,
} from "@/initiatives/store";
import { botConfigNumber, botConfigStrings, getBotConfig } from "@/lib/config/bot-config";
import { SERVER_ENV } from "@/lib/contracts/env";
import { getServerEnv } from "@/lib/env/server";
import { logger } from "@/lib/logger";
import { runLearningTick, type LearningTickResult } from "@/lib/learning";
import { getSupabaseAdmin } from "@/lib/supabase/client";
import { purgeDueDeletions } from "@/lib/privacy/deletion";
import { createOutgoingTextSender } from "@/whatsapp/outgoing";
import { sendMetaText } from "@/whatsapp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: Request, secret: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  const provided = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim();
  if (!provided) return false;
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(secret, "utf8").digest();
  return timingSafeEqual(a, b);
}

export async function GET(request: Request): Promise<Response> {
  let env: ReturnType<typeof getServerEnv>;
  try {
    env = getServerEnv();
  } catch (error) {
    logger.error("jobs.env_unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
    return new Response("Server Misconfigured", { status: 503 });
  }

  const secrets = [env[SERVER_ENV.sahbiMcpSecret], env[SERVER_ENV.cronSecret]].filter(
    (value): value is string => Boolean(value),
  );
  if (secrets.length === 0) return new Response("Server Misconfigured", { status: 503 });
  if (!secrets.some((secret) => authorized(request, secret))) {
    return new Response("Unauthorized", { status: 401 });
  }

  // The 7-day account deletions are executed here, not in the chat: the
  // promise stays real even if the user never writes again.
  const deletions = await purgeDueDeletions({ admin: getSupabaseAdmin() }).catch((error) => {
    logger.error("jobs.deletion_purge_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return { purged: 0, failed: 0 };
  });

  // Retention also runs here: the inline trim in the webhook is best-effort
  // and would never fire for users who stopped writing.
  const retention = await trimMessagesPerUser({ keep: 30 }).catch((error) => {
    logger.error("jobs.retention_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return { scanned: 0, removed: 0 };
  });

  // Self-learning backbone (migration 0031). Off unless
  // SAHBI_LEARNING_ENABLED=true; a failure here never blocks the other jobs.
  // `?learning=force` runs the daily pass now (ops/testing) behind the same
  // shared-secret guard.
  const forceLearning = new URL(request.url).searchParams.get("learning") === "force";
  let learning: LearningTickResult | { failed: true };
  try {
    learning = await runLearningTick({ force: forceLearning });
  } catch (error) {
    logger.error("jobs.learning_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    learning = { failed: true };
  }

  const accessToken = env[SERVER_ENV.whatsappAccessToken];
  const phoneNumberId = env[SERVER_ENV.whatsappPhoneNumberId];
  const apiVersion = env[SERVER_ENV.whatsappApiVersion];
  if (!accessToken || !phoneNumberId) {
    return new Response("WhatsApp gateway not configured", { status: 503 });
  }

  const supabase = getSupabaseAdmin();
  // Free text inside the 24h window; approved template fallback outside it.
  const reminderSender = createReminderSender({
    accessToken,
    phoneNumberId,
    apiVersion,
    templateName: env[SERVER_ENV.whatsappTemplateReminder],
    templateLanguage: env[SERVER_ENV.whatsappTemplateReminderLang],
  });
  const resolveUserPhone = async (userId: string): Promise<string | null> => {
    const { data, error } = await supabase
      .from("users")
      .select("phone")
      .eq("id", userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data?.phone ?? null;
  };

  const reminderExecutor = createReminderExecutor({
    async getCommitment(id) {
      const { data, error } = await supabase
        .from("commitments")
        .select("id, user_id, title, status")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data as { id: string; user_id: string; title: string; status: string } | null;
    },
    getUserPhone: resolveUserPhone,
    async send({ to, text }) {
      return reminderSender({ to, text });
    },
    async recordSent({ userId, commitmentId, text, waMessageIds, traceId }) {
      const waMessageId = waMessageIds[0];
      try {
        if (!waMessageId) {
          logger.warn("jobs.reminder_no_message_id", {
            commitment_id: commitmentId,
            trace_id: traceId,
          });
          return;
        }
        const { error } = await supabase.from("messages").upsert(
          {
            user_id: userId,
            wa_message_id: waMessageId,
            role: "assistant",
            content: text,
            model: "sahbi-job",
            trace_id: traceId,
          },
          { onConflict: "wa_message_id", ignoreDuplicates: true },
        );
        if (error) throw new Error(error.message);
        logger.info("jobs.reminder_sent", {
          commitment_id: commitmentId,
          trace_id: traceId,
          wa_message_id: waMessageId,
          model: "sahbi-job",
        });
      } catch (error) {
        // The reminder already reached Meta: never fail the job for a log row.
        logger.warn("jobs.reminder_record_failed", {
          commitment_id: commitmentId,
          trace_id: traceId,
          wa_message_id: waMessageId ?? null,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  });

  const recurringExecutor = createRecurringExecutor({
    async getTask(id) {
      const { data, error } = await supabase
        .from("recurring_tasks")
        .select("id, user_id, title, rule, timezone, status")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const row = data as {
        id: string;
        user_id: string;
        title: string;
        rule: unknown;
        timezone?: string | null;
        status: string;
      };
      let rule;
      try {
        rule = normalizeRecurrenceRule(row.rule);
      } catch {
        return null;
      }
      return {
        id: row.id,
        user_id: row.user_id,
        title: row.title,
        rule,
        timezone: row.timezone || "Africa/Tunis",
        status: row.status,
      };
    },
    getUserPhone: resolveUserPhone,
    async enqueueNext(input) {
      await enqueueRecurringOccurrence(input);
    },
    async updateAfterRun(id, patch) {
      const { error } = await supabase
        .from("recurring_tasks")
        .update({
          last_run_at: patch.lastRunAt,
          next_run_at: patch.nextRunAt,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id);
      if (error) throw new Error(error.message);
    },
    async send({ to, text }) {
      return reminderSender({ to, text });
    },
    async recordSent({ userId, recurrenceId, title, text, waMessageIds, traceId }) {
      const waMessageId = waMessageIds[0];
      try {
        if (!waMessageId) {
          logger.warn("jobs.recurring_no_message_id", {
            recurrence_id: recurrenceId,
            trace_id: traceId,
          });
          return;
        }
        const { error } = await supabase.from("messages").upsert(
          {
            user_id: userId,
            wa_message_id: waMessageId,
            role: "assistant",
            content: text,
            model: "sahbi-job",
            trace_id: traceId,
          },
          { onConflict: "wa_message_id", ignoreDuplicates: true },
        );
        if (error) throw new Error(error.message);
        logger.info("jobs.recurring_sent", {
          recurrence_id: recurrenceId,
          title,
          trace_id: traceId,
          wa_message_id: waMessageId,
          model: "sahbi-job",
        });
      } catch (error) {
        // The reminder already reached Meta: never fail the job for a log row.
        logger.warn("jobs.recurring_record_failed", {
          recurrence_id: recurrenceId,
          trace_id: traceId,
          wa_message_id: waMessageId ?? null,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  });

  const backgroundExecutor = createBackgroundExecutor({
    getUserPhone: resolveUserPhone,
    async send({ to, text }) {
      await reminderSender({ to, text });
    },
    async trimMessages(keep) {
      const result = await trimMessagesPerUser({ keep });
      return result.removed;
    },
  });

  // Follow-up check-ins: read the real state of the followed target, send
  // through the same guarded outgoing path, and only queue the next cycle
  // when the capability gate allows it (no scheduler -> nothing written).
  const outgoingText = createOutgoingTextSender({
    send: (input) => sendMetaText(input, { accessToken, phoneNumberId, apiVersion }),
  });
  const followUpExecutor = createFollowUpExecutor({
    getTargetState: createFollowUpTargetReader({
      async getJob(id) {
        const { data, error } = await supabase
          .from("scheduled_jobs")
          .select("status,last_error")
          .eq("id", id)
          .maybeSingle();
        if (error) throw new Error(error.message);
        return (data as { status: string; last_error?: string | null } | null) ?? null;
      },
      async getCommitment(id) {
        const { data, error } = await supabase
          .from("commitments")
          .select("status")
          .eq("id", id)
          .maybeSingle();
        if (error) throw new Error(error.message);
        return (data as { status: string } | null) ?? null;
      },
    }),
    send: async ({ to, text }) => {
      await outgoingText({ to, text });
    },
    scheduleNext: createFollowUpScheduleNext({ tickMinutes: followUpTickMinutes() }),
  });

  const summary = await runDueJobs({
    store: createSupabaseJobStore(),
    executor: {
      async execute(job: DueJob) {
        if (job.kind === "commitment_reminder") {
          return reminderExecutor.execute(job);
        }
        if (job.kind === "recurring_reminder") {
          return recurringExecutor.execute(job);
        }
        if (job.kind === "follow_up") {
          return followUpExecutor.execute(job);
        }
        return backgroundExecutor.execute(job);
      },
    },
    limit: 20,
  });

  // Expired subscriptions go back to Free (a plan change is time-based).
  let plansExpired = 0;
  try {
    const { data, error } = await supabase.rpc("expire_plans");
    if (error) throw new Error(error.message);
    plansExpired = typeof data === "number" ? data : 0;
  } catch (error) {
    logger.error("jobs.expire_plans_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  // Proactive initiatives: only inside the 20-hour window opened by the
  // user's last message, after a quiet period, a few times a day at most.
  const botConfig = await getBotConfig();
  const initiativeNow = new Date();
  const initiativeDay = tunisDay(initiativeNow);
  const windowHours = botConfigNumber(botConfig, "weights.initiative_window_hours", 20);
  const initiativeSummary = await runInitiativeSweep({
    listCandidates: (limit) =>
      loadInitiativeCandidates(supabase, {
        limit,
        windowHours,
        tunisDay: initiativeDay,
        now: initiativeNow,
      }),
    send: async ({ to, text }) => {
      await sendMetaText({ to, text }, { accessToken, phoneNumberId, apiVersion });
    },
    recordSent: ({ userId, template, text, at }) =>
      recordInitiativeSent(supabase, { userId, template, text, at, tunisDay: initiativeDay }),
    templates: {
      absence: botConfigStrings(botConfig, "initiative.absence", []),
      topic: botConfigStrings(botConfig, "initiative.topic", []),
      task: botConfigStrings(botConfig, "initiative.task", []),
    },
    now: initiativeNow,
    limit: 5,
    enabled: botConfig["initiative.enabled"] !== false,
    windowHours,
    quietMinutes: botConfigNumber(botConfig, "weights.initiative_quiet_minutes", 90),
    dailyMax: botConfigNumber(botConfig, "weights.initiative_daily_max", 3),
    minGapHours: botConfigNumber(botConfig, "weights.initiative_min_gap_hours", 3),
  }).catch((error) => {
    logger.error("jobs.initiatives_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return { considered: 0, sent: 0, skipped: 0, failed: 0 };
  });

  logger.info("jobs.run", {
    ...summary,
    deletions,
    retention,
    plansExpired,
    initiatives: initiativeSummary,
    learning,
  });
  return Response.json({
    ...summary,
    deletions,
    retention,
    plansExpired,
    initiatives: initiativeSummary,
    learning,
  });
}
