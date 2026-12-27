/** Executes commitment reminder jobs by sending a WhatsApp message. */

import { DEFAULT_REMINDER_TITLE } from "@/whatsapp/reminders";

import { jobReminderChannel, type ReminderChannel } from "./channel";
import { jobTraceId, type DueJob, type JobExecutionResult, type JobExecutor } from "./runner";

export interface ReminderCommitment {
  id: string;
  user_id: string;
  title: string;
  status: string;
}

export interface ReminderSentRecord {
  userId: string;
  commitmentId: string;
  phone: string;
  text: string;
  /** Meta ids of the chunks the sender accepted (usually one). */
  waMessageIds: string[];
  traceId: string;
}

export interface ReminderContext {
  getCommitment(id: string): Promise<ReminderCommitment | null>;
  getUserPhone(userId: string): Promise<string | null>;
  send(input: {
    to: string;
    text: string;
    userId: string;
    dedupeKey?: string;
    channel?: ReminderChannel;
  }): Promise<string[] | void>;
  /** Best-effort persistence of the sent reminder (never blocks delivery). */
  recordSent?(input: ReminderSentRecord): Promise<void>;
}

const ACTIVE = new Set(["open", "waiting", "snoozed"]);

/** "⏰ تذكير: <title>", or just "⏰ تذكير" when no subject was given. */
export function reminderMessageText(title: string): string {
  const subject = title.trim();
  if (subject.length === 0 || subject === DEFAULT_REMINDER_TITLE) return "⏰ تذكير";
  return `⏰ تذكير: ${subject}`;
}

export function createReminderExecutor(context: ReminderContext): JobExecutor {
  return {
    async execute(job: DueJob): Promise<JobExecutionResult> {
      if (job.kind !== "commitment_reminder") {
        throw new Error(`Unsupported job kind: ${job.kind}`);
      }

      const commitmentId =
        typeof job.payload.commitment_id === "string" ? job.payload.commitment_id : "";
      if (!commitmentId) throw new Error("Missing commitment_id in job payload.");

      const traceId = jobTraceId(job);

      const commitment = await context.getCommitment(commitmentId);
      // The task may have been completed/cancelled after the job was queued.
      if (!commitment || !ACTIVE.has(commitment.status)) return { traceId };

      const phone = await context.getUserPhone(commitment.user_id);
      if (!phone) throw new Error("No WhatsApp number for this user.");

      const text = reminderMessageText(commitment.title);
      const channel = jobReminderChannel(job.payload);
      const sent = await context.send({
        to: phone,
        text,
        userId: commitment.user_id,
        dedupeKey: `reminder:${job.id}`,
        ...(channel ? { channel } : {}),
      });
      const waMessageIds = Array.isArray(sent)
        ? sent.filter((id): id is string => typeof id === "string" && id.length > 0)
        : [];

      if (context.recordSent) {
        // The message reached Meta already: a logging failure must never
        // throw and make the job look failed (which would resend it).
        await context
          .recordSent({
            userId: commitment.user_id,
            commitmentId: commitment.id,
            phone,
            text,
            waMessageIds,
            traceId,
          })
          .catch(() => {});
      }

      return {
        traceId,
        ...(waMessageIds[0] ? { waMessageId: waMessageIds[0] } : {}),
      };
    },
  };
}
