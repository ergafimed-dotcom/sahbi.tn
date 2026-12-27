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
  createReminderBatchExecutor,
  createReminderExecutor,
  createReminderSender,
  createSupabaseJobStore,
  isWithinSessionWindow,
  enqueueRecurringOccurrence,
  followUpTickMinutes,
  normalizeRecurrenceRule,
  runDueJobs,
  trimMessagesPerUser,
  type DueJob,
} from "@/jobs";
import type { ReminderChannel } from "@/jobs/channel";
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
import { readMonthlyServiceUsage } from "@/whatsapp/usage";
import { sendTelegramText } from "@/telegram/client";
import { createSupabaseTelegramLinkStore } from "@/telegram/links";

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
  const templateDisabled = ["false", "0", "off", "no"].includes(
    (env[SERVER_ENV.whatsappReminderTemplateEnabled] ?? "").trim().toLowerCase(),
  );
  const reminderTemplateName = templateDisabled
    ? ""
    : env[SERVER_ENV.whatsappTemplateReminder] ?? "";
  // Free text inside the 24h window; approved template fallback outside it.
  const reminderSender = createReminderSender({
    accessToken,
    phoneNumberId,
    apiVersion,
    templateName: reminderTemplateName,
    templateLanguage: env[SERVER_ENV.whatsappTemplateReminderLang],
  });
  const telegramToken = (env[SERVER_ENV.telegramBotToken] ?? "").trim();
  const telegramConfig = telegramToken ? { token: telegramToken } : null;
  const telegramLinks = telegramConfig ? createSupabaseTelegramLinkStore() : null;
  const resolveUserPhone = async (userId: string): Promise<string | null> => {
    const { data, error } = await supabase
      .from("users")
      .select("phone")
      .eq("id", userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data?.phone ?? null;
  };
  const lastUserActivity = async (
    userId: string,
  ): Promise<{ at: string; channel: "telegram" | "whatsapp" } | null> => {
    const { data, error } = await supabase
      .from("messages")
      .select("created_at, wa_message_id")
      .eq("user_id", userId)
      .eq("role", "user")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const row = data as { created_at?: string; wa_message_id?: string | null } | null;
    if (!row?.created_at) return null;
    // Telegram turns are stored with a `tg:` message key; WhatsApp turns
    // carry Meta's own message id.
    const waMessageId = typeof row.wa_message_id === "string" ? row.wa_message_id : "";
    return {
      at: row.created_at,
      channel: waMessageId.startsWith("tg:") ? "telegram" : "whatsapp",
    };
  };

  /**
   * Cost-aware, channel-aware reminder delivery:
   *  - a reminder created on Telegram, or for a user whose last message is on
   *    Telegram, leaves on Telegram (free) even inside the 24h Meta window;
   *  - otherwise inside the 24h Service window: WhatsApp free-form (free);
   *  - outside it with a Telegram link: the SAME reminder on Telegram (free,
   *    no Meta Utility template);
   *  - outside it without Telegram: one approved Utility template (deduped).
   */
  const deliverReminder = async (input: {
    to: string;
    text: string;
    userId?: string;
    dedupeKey?: string;
    channel?: string;
  }): Promise<string[]> => {
    const dedupeKey = input.dedupeKey;
    if (input.userId) {
      const userId = input.userId;
      const last = await lastUserActivity(userId).catch(() => null);
      // Telegram-first when the reminder was created there or the user's
      // latest conversation is there: never spend WhatsApp Service/Template.
      const wantsTelegram =
        input.channel === "telegram" || last?.channel === "telegram";
      const withinWindow = isWithinSessionWindow(last?.at ?? null);
      const tryTelegram = async (): Promise<string[] | null> => {
        if (!telegramConfig || !telegramLinks) return null;
        const chatId =
          (await telegramLinks.findChatByUserId(userId).catch(() => null)) ??
          (await telegramLinks.findChatByPhone(input.to).catch(() => null));
        if (!chatId) return null;
        try {
          const sent = await sendTelegramText(
            { chatId, text: input.text },
            telegramConfig,
          );
          logger.info("jobs.reminder_via_telegram", {
            user_id: userId,
            chat_id: chatId,
          });
          return sent.messageIds.map((id) => `tg:${id}`);
        } catch (error) {
          // Telegram outage: fall through to the WhatsApp path below.
          logger.warn("jobs.reminder_telegram_failed", {
            user_id: userId,
            chat_id: chatId,
            error: error instanceof Error ? error.message : String(error),
          });
          return null;
        }
      };
      if (wantsTelegram || !withinWindow) {
        const viaTelegram = await tryTelegram();
        if (viaTelegram) return viaTelegram;
      }
      if (!withinWindow && reminderTemplateName) {
        const ids = await reminderSender({
          to: input.to,
          text: input.text,
          forceTemplate: true,
          ...(dedupeKey ? { dedupeKey } : {}),
        });
        logger.info("jobs.reminder_via_template", {
          user_id: userId,
          template: reminderTemplateName,
        });
        return ids;
      }
    }
    return reminderSender({
      to: input.to,
      text: input.text,
      ...(dedupeKey ? { dedupeKey } : {}),
    });
  };

  const recordReminderSent = async ({
    userId,
    commitmentId,
    text,
    waMessageIds,
    traceId,
  }: {
    userId: string;
    commitmentId: string;
    text: string;
    waMessageIds: string[];
    traceId: string;
  }): Promise<void> => {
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
      // The reminder already left: never fail the job for a log row.
      logger.warn("jobs.reminder_record_failed", {
        commitment_id: commitmentId,
        trace_id: traceId,
        wa_message_id: waMessageId ?? null,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const recordRecurringSent = async ({
    userId,
    recurrenceId,
    title,
    text,
    waMessageIds,
    traceId,
  }: {
    userId: string;
    recurrenceId: string;
    title: string;
    text: string;
    waMessageIds: string[];
    traceId: string;
  }): Promise<void> => {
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
      // The reminder already left: never fail the job for a log row.
      logger.warn("jobs.recurring_record_failed", {
        recurrence_id: recurrenceId,
        trace_id: traceId,
        wa_message_id: waMessageId ?? null,
        error: error instanceof Error ? error.message : String(error),
      });
    }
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
    async send({ to, text, userId, dedupeKey, channel }) {
      return deliverReminder({
        to,
        text,
        userId,
        ...(dedupeKey ? { dedupeKey } : {}),
        ...(channel ? { channel } : {}),
      });
    },
    recordSent: recordReminderSent,
  });

  const getRecurringTask = async (id: string) => {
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
  };
  const enqueueNextOccurrence = async (input: {
    recurrenceId: string;
    userId: string;
    phone: string;
    runAt: string;
    label?: string;
    channel?: ReminderChannel;
  }) => {
    await enqueueRecurringOccurrence(input);
  };
  const updateRecurringAfterRun = async (
    id: string,
    patch: { lastRunAt: string; nextRunAt: string },
  ) => {
    const { error } = await supabase
      .from("recurring_tasks")
      .update({
        last_run_at: patch.lastRunAt,
        next_run_at: patch.nextRunAt,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (error) throw new Error(error.message);
  };

  const recurringExecutor = createRecurringExecutor({
    getTask: getRecurringTask,
    getUserPhone: resolveUserPhone,
    enqueueNext: enqueueNextOccurrence,
    updateAfterRun: updateRecurringAfterRun,
    async send({ to, text, userId, dedupeKey, channel }) {
      return deliverReminder({
        to,
        text,
        userId,
        ...(dedupeKey ? { dedupeKey } : {}),
        ...(channel ? { channel } : {}),
      });
    },
    recordSent: recordRecurringSent,
  });

  // Simultaneous reminders for the same number leave as ONE message: one
  // Service message instead of one per due task.
  const reminderBatchExecutor = createReminderBatchExecutor({
    getCommitment: async (id) => {
      const { data, error } = await supabase
        .from("commitments")
        .select("id, user_id, title, status")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data as { id: string; user_id: string; title: string; status: string } | null;
    },
    getRecurringTask,
    getUserPhone: resolveUserPhone,
    enqueueNext: enqueueNextOccurrence,
    updateRecurringAfterRun,
    async send({ to, text, userId, dedupeKey, channel }) {
      return deliverReminder({
        to,
        text,
        userId,
        ...(dedupeKey ? { dedupeKey } : {}),
        ...(channel ? { channel } : {}),
      });
    },
    recordCommitmentSent: recordReminderSent,
    recordRecurringSent,
  });

  const backgroundExecutor = createBackgroundExecutor({
    getUserPhone: resolveUserPhone,
    async send({ to, text }) {
      await deliverReminder({ to, text });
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
      async executeBatch(jobs: DueJob[]) {
        // Grouped by phone in the store; every group is reminders only.
        return reminderBatchExecutor.executeBatch!(jobs);
      },
    },
    limit: 20,
  });

  // Service-message quota monitoring (1000 free/month since Oct 2026). Reads
  // Meta's `pricing` from our stored status callbacks, no extra API call.
  const whatsappUsage = await readMonthlyServiceUsage().catch((error) => {
    logger.warn("whatsapp.usage_read_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  });
  if (whatsappUsage?.overLimit) {
    logger.error("whatsapp.service_quota_exhausted", {
      month: whatsappUsage.month,
      serviceDelivered: whatsappUsage.serviceDelivered,
      billableService: whatsappUsage.billableService,
      limit: whatsappUsage.limit,
    });
  } else if (whatsappUsage?.nearLimit) {
    logger.warn("whatsapp.service_quota_near_limit", {
      month: whatsappUsage.month,
      serviceDelivered: whatsappUsage.serviceDelivered,
      remaining: whatsappUsage.remaining,
      limit: whatsappUsage.limit,
    });
  }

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
    whatsappUsage,
  });
  return Response.json({
    ...summary,
    deletions,
    retention,
    plansExpired,
    initiatives: initiativeSummary,
    learning,
    whatsappUsage,
  });
}
