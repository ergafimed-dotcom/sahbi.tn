/**
 * Batched reminder executor: simultaneous reminders for the same WhatsApp
 * number leave as ONE message (one Service message instead of several) while
 * every job keeps its own trace id, record and recurrence chain.
 */

import { DEFAULT_TIMEZONE } from "@/lib/date";

import { jobReminderChannel, type ReminderChannel } from "./channel";
import { nextOccurrenceDetail } from "./recurrence";
import {
  recurrenceReminderText,
  type RecurringSentRecord,
  type RecurringTaskState,
} from "./recurring-tasks";
import {
  reminderMessageText,
  type ReminderCommitment,
  type ReminderSentRecord,
} from "./reminder-executor";
import { jobTraceId, type DueJob, type JobExecutionResult, type JobExecutor } from "./runner";

export interface ReminderBatchContext {
  getCommitment(id: string): Promise<ReminderCommitment | null>;
  getRecurringTask(id: string): Promise<RecurringTaskState | null>;
  getUserPhone(userId: string): Promise<string | null>;
  enqueueNext(input: {
    recurrenceId: string;
    userId: string;
    phone: string;
    runAt: string;
    label?: string;
    channel?: ReminderChannel;
  }): Promise<void>;
  updateRecurringAfterRun?(
    id: string,
    patch: { lastRunAt: string; nextRunAt: string },
  ): Promise<void>;
  send(input: {
    to: string;
    text: string;
    userId: string;
    dedupeKey?: string;
    channel?: ReminderChannel;
  }): Promise<string[] | void>;
  recordCommitmentSent?(input: ReminderSentRecord): Promise<void>;
  recordRecurringSent?(input: RecurringSentRecord): Promise<void>;
  now?: () => Date;
}

interface PreparedReminder {
  job: DueJob;
  traceId: string;
  userId: string;
  phone: string;
  text: string;
  channel?: ReminderChannel;
  commitmentId?: string;
  recurrenceId?: string;
  title?: string;
}

const ACTIVE_COMMITMENT = new Set(["open", "waiting", "snoozed"]);

/**
 * Joins several reminder texts into one WhatsApp message. A single reminder
 * keeps its exact wording; several share one header and one bullet each.
 */
export function combineReminderTexts(texts: readonly string[]): string {
  const lines = texts.map((text) => text.trim()).filter((text) => text.length > 0);
  if (lines.length === 0) return "";
  if (lines.length === 1) return lines[0]!;
  const bullets = lines.map((line) => {
    const stripped = line
      .replace(/^(?:⏰|🕌)\s*(?:تذكير|تذكيراتك)?\s*:?\s*/u, "")
      .trim();
    return `• ${stripped.length > 0 ? stripped : line}`;
  });
  return `⏰ تذكيراتك:\n${bullets.join("\n")}`;
}

export function createReminderBatchExecutor(context: ReminderBatchContext): JobExecutor {
  const now = context.now ?? (() => new Date());

  async function prepare(job: DueJob): Promise<
    | { kind: "skip"; result: JobExecutionResult }
    | { kind: "send"; item: PreparedReminder }
  > {
    const traceId = jobTraceId(job);
    const channel = jobReminderChannel(job.payload);

    if (job.kind === "commitment_reminder") {
      const commitmentId =
        typeof job.payload.commitment_id === "string" ? job.payload.commitment_id : "";
      if (!commitmentId) throw new Error("Missing commitment_id in job payload.");
      const commitment = await context.getCommitment(commitmentId);
      if (!commitment || !ACTIVE_COMMITMENT.has(commitment.status)) {
        return { kind: "skip", result: { traceId } };
      }
      const phone = await context.getUserPhone(commitment.user_id);
      if (!phone) throw new Error("No WhatsApp number for this user.");
      return {
        kind: "send",
        item: {
          job,
          traceId,
          userId: commitment.user_id,
          phone,
          text: reminderMessageText(commitment.title),
          ...(channel ? { channel } : {}),
          commitmentId: commitment.id,
        },
      };
    }

    if (job.kind === "recurring_reminder") {
      const recurrenceId =
        typeof job.payload.recurrence_id === "string" ? job.payload.recurrence_id : "";
      if (!recurrenceId) throw new Error("Missing recurrence_id in job payload.");
      const task = await context.getRecurringTask(recurrenceId);
      if (!task || task.status !== "active") {
        return { kind: "skip", result: { traceId } };
      }
      const phone =
        (typeof job.payload.phone === "string" && job.payload.phone) ||
        (await context.getUserPhone(task.user_id));
      if (!phone) throw new Error("No WhatsApp number for this user.");

      const at = now();
      const timezone = task.timezone || DEFAULT_TIMEZONE;
      const runAtMs = job.runAt ? Date.parse(job.runAt) : NaN;
      const base =
        Number.isFinite(runAtMs) && runAtMs <= at.getTime() ? new Date(runAtMs) : at;
      let next = nextOccurrenceDetail(task.rule, base, timezone);
      // A tick delayed past one or more occurrences skips the backlog.
      if (next.at.getTime() <= at.getTime()) {
        next = nextOccurrenceDetail(task.rule, at, timezone);
      }
      await context.enqueueNext({
        recurrenceId: task.id,
        userId: task.user_id,
        phone,
        runAt: next.at.toISOString(),
        ...(channel ? { channel } : {}),
        ...(next.label ? { label: next.label } : {}),
      });
      await context.updateRecurringAfterRun?.(task.id, {
        lastRunAt: at.toISOString(),
        nextRunAt: next.at.toISOString(),
      });

      const label = typeof job.payload.label === "string" ? job.payload.label : undefined;
      return {
        kind: "send",
        item: {
          job,
          traceId,
          userId: task.user_id,
          phone,
          text: recurrenceReminderText(task, label),
          ...(channel ? { channel } : {}),
          recurrenceId: task.id,
          title: task.title,
        },
      };
    }

    throw new Error(`Unsupported job kind: ${job.kind}`);
  }

  async function executeBatch(
    jobs: DueJob[],
  ): Promise<Record<string, JobExecutionResult | void>> {
    const results: Record<string, JobExecutionResult | void> = {};
    const sendable: PreparedReminder[] = [];

    for (const job of jobs) {
      const prepared = await prepare(job);
      if (prepared.kind === "skip") {
        results[job.id] = prepared.result;
      } else {
        sendable.push(prepared.item);
      }
    }
    if (sendable.length === 0) return results;

    const first = sendable[0]!;
    const text = combineReminderTexts(sendable.map((item) => item.text));
    const sent = await context.send({
      to: first.phone,
      text,
      userId: first.userId,
      dedupeKey: `reminder-batch:${first.job.id}`,
      ...(first.channel ? { channel: first.channel } : {}),
    });
    const waMessageIds = Array.isArray(sent)
      ? sent.filter((id): id is string => typeof id === "string" && id.length > 0)
      : [];
    const primaryId = waMessageIds[0];

    for (const item of sendable) {
      const result: JobExecutionResult = {
        traceId: item.traceId,
        ...(primaryId ? { waMessageId: primaryId } : {}),
      };
      results[item.job.id] = result;
      // Recording is best effort and never undoes an already-sent reminder.
      if (item.commitmentId && context.recordCommitmentSent) {
        await context
          .recordCommitmentSent({
            userId: item.userId,
            commitmentId: item.commitmentId,
            phone: item.phone,
            text,
            waMessageIds,
            traceId: item.traceId,
          })
          .catch(() => {});
      }
      if (item.recurrenceId && context.recordRecurringSent) {
        await context
          .recordRecurringSent({
            userId: item.userId,
            recurrenceId: item.recurrenceId,
            title: item.title ?? "",
            phone: item.phone,
            text,
            waMessageIds,
            traceId: item.traceId,
          })
          .catch(() => {});
      }
    }
    return results;
  }

  return {
    // Groups of one go through the regular executor; this one only sees batches.
    async execute(job) {
      const results = await executeBatch([job]);
      return results[job.id];
    },
    executeBatch,
  };
}
