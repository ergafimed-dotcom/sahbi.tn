/**
 * One spine for "create a task and queue its WhatsApp reminder".
 *
 * Used by the Sahbi MCP `sahbi_task_create` tool and by the deterministic
 * WhatsApp fast path, so both store the commitment and the durable job the
 * same way (same idempotency key, same payload the reminder executor reads).
 */

import type { Commitment } from "@/lib/contracts/commitments";
import { getSupabaseAdmin } from "@/lib/supabase/client";
import { createSupabaseMemoryService } from "@/memory";

import type { ReminderChannel } from "./channel";

export interface CreateTaskInput {
  phone: string;
  title: string;
  /** ISO-8601 due time; null stores the task without a deadline. */
  dueAt: string | null;
  /** Queue the WhatsApp reminder when dueAt is set (default true). */
  remind?: boolean;
  /** Where the task came from, stored in commitments.source_context. */
  source?: string;
  /** Preferred delivery channel for the queued reminder. */
  channel?: ReminderChannel;
}

export interface CreatedTask {
  task: Commitment;
  reminderJobId: string | null;
}

export async function createTaskWithReminder(input: CreateTaskInput): Promise<CreatedTask> {
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(input.phone);
  const task = await memory.commitments.create({
    user_id: user.id,
    title: input.title,
    direction: "reminder",
    due_at: input.dueAt,
    source_context: input.source ?? "mcp:openbot:main",
  });

  let reminderJobId: string | null = null;
  if (input.dueAt && input.remind !== false) {
    const { data, error } = await getSupabaseAdmin()
      .from("scheduled_jobs")
      .insert({
        user_id: user.id,
        kind: "commitment_reminder",
        run_at: input.dueAt,
        idempotency_key: `task-reminder:${task.id}:${input.dueAt}`,
        payload: {
          commitment_id: task.id,
          phone: input.phone,
          ...(input.channel ? { channel: input.channel } : {}),
        },
      })
      .select("id")
      .maybeSingle();
    if (error && error.code !== "23505") throw new Error(error.message);
    reminderJobId = (data as { id: string } | null)?.id ?? null;
  }

  return { task, reminderJobId };
}
