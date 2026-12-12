/** Executes commitment reminder jobs by sending a WhatsApp message. */

import type { DueJob, JobExecutor } from "./runner";

export interface ReminderCommitment {
  id: string;
  user_id: string;
  title: string;
  status: string;
}

export interface ReminderContext {
  getCommitment(id: string): Promise<ReminderCommitment | null>;
  getUserPhone(userId: string): Promise<string | null>;
  send(input: { to: string; text: string }): Promise<void>;
}

const ACTIVE = new Set(["open", "waiting", "snoozed"]);

export function createReminderExecutor(context: ReminderContext): JobExecutor {
  return {
    async execute(job: DueJob) {
      if (job.kind !== "commitment_reminder") {
        throw new Error(`Unsupported job kind: ${job.kind}`);
      }

      const commitmentId =
        typeof job.payload.commitment_id === "string" ? job.payload.commitment_id : "";
      if (!commitmentId) throw new Error("Missing commitment_id in job payload.");

      const commitment = await context.getCommitment(commitmentId);
      // The task may have been completed/cancelled after the job was queued.
      if (!commitment || !ACTIVE.has(commitment.status)) return;

      const phone = await context.getUserPhone(commitment.user_id);
      if (!phone) throw new Error("No WhatsApp number for this user.");

      await context.send({
        to: phone,
        text: `⏰ تذكير: ${commitment.title}`,
      });
    },
  };
}
