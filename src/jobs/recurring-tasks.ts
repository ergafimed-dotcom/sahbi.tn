/**
 * Recurring reminders / routines: storage, scheduling chain and executor.
 *
 * Every recurring task ("كل يوم الساعة 10", "كل 3 أيام", "أوقات الصلاة") is
 * one row in `recurring_tasks` plus one durable `recurring_reminder` row in
 * `scheduled_jobs` for its next occurrence. When an occurrence runs, the next
 * one is enqueued (idempotent on `recurring:<task>:<runAt>`) BEFORE sending,
 * so a send failure never breaks the chain.
 */

import { DEFAULT_TIMEZONE } from "@/lib/date";
import { getSupabaseAdmin } from "@/lib/supabase/client";
import { createSupabaseMemoryService } from "@/memory";

import type { ReminderChannel } from "./channel";
import { jobReminderChannel } from "./channel";
import {
  describeRecurrence,
  formatLocalTime,
  nextOccurrence,
  nextOccurrenceDetail,
  normalizeRecurrenceRule,
  prepareRuleForCreation,
  type RecurrenceRule,
} from "./recurrence";
import { jobTraceId, type DueJob, type JobExecutionResult, type JobExecutor } from "./runner";

export interface RecurringTask {
  id: string;
  user_id: string;
  title: string;
  rule: RecurrenceRule;
  timezone: string;
  status: "active" | "paused" | "cancelled";
  next_run_at: string | null;
  last_run_at: string | null;
  source: string | null;
  created_at: string;
}

interface RecurringRow {
  id: string;
  user_id: string;
  title: string;
  rule: unknown;
  timezone?: string | null;
  status: string;
  next_run_at?: string | null;
  last_run_at?: string | null;
  source?: string | null;
  created_at: string;
}

function mapRecurringRow(row: RecurringRow): RecurringTask | null {
  let rule: RecurrenceRule;
  try {
    rule = normalizeRecurrenceRule(row.rule);
  } catch {
    return null;
  }
  const status =
    row.status === "paused" || row.status === "cancelled" ? row.status : "active";
  return {
    id: row.id,
    user_id: row.user_id,
    title: row.title,
    rule,
    timezone: row.timezone || DEFAULT_TIMEZONE,
    status,
    next_run_at: row.next_run_at ?? null,
    last_run_at: row.last_run_at ?? null,
    source: row.source ?? null,
    created_at: row.created_at,
  };
}

export interface CreateRecurringTaskInput {
  phone: string;
  title: string;
  rule: unknown;
  now?: Date;
  source?: string;
  /** Preferred delivery channel carried by every occurrence. */
  channel?: ReminderChannel;
  timezone?: string;
}

export interface CreatedRecurringTask {
  task: RecurringTask;
  recurrenceId: string;
  firstRunAt: string;
  description: string;
  reminderJobId: string | null;
}

export async function createRecurringTask(
  input: CreateRecurringTaskInput,
): Promise<CreatedRecurringTask> {
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(input.phone);
  const timezone = input.timezone ?? DEFAULT_TIMEZONE;
  const now = input.now ?? new Date();
  const rule = prepareRuleForCreation(normalizeRecurrenceRule(input.rule), now, timezone);
  const detail = nextOccurrenceDetail(rule, now, timezone);
  const title = input.title.trim().slice(0, 200) || "تذكير";

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("recurring_tasks")
    .insert({
      user_id: user.id,
      title,
      rule,
      timezone,
      status: "active",
      next_run_at: detail.at.toISOString(),
      source: input.source ?? "whatsapp",
    })
    .select("id, user_id, title, rule, timezone, status, next_run_at, last_run_at, source, created_at")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Could not create recurring task.");

  const task = mapRecurringRow(data as RecurringRow);
  if (!task) throw new Error("Stored recurring rule is invalid.");

  const job = await enqueueRecurringOccurrence({
    recurrenceId: task.id,
    userId: user.id,
    phone: input.phone,
    runAt: detail.at.toISOString(),
    ...(input.channel ? { channel: input.channel } : {}),
    ...(detail.label ? { label: detail.label } : {}),
  });

  return {
    task,
    recurrenceId: task.id,
    firstRunAt: detail.at.toISOString(),
    description: describeRecurrence(task.rule),
    reminderJobId: job.id,
  };
}

export interface EnqueueRecurringInput {
  recurrenceId: string;
  userId: string;
  phone: string;
  runAt: string;
  label?: string;
  channel?: ReminderChannel;
}

/** Inserts the next occurrence job; idempotent on its key. */
export async function enqueueRecurringOccurrence(
  input: EnqueueRecurringInput,
): Promise<{ id: string | null; inserted: boolean }> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("scheduled_jobs")
    .upsert(
      {
        user_id: input.userId,
        kind: "recurring_reminder",
        run_at: input.runAt,
        idempotency_key: `recurring:${input.recurrenceId}:${input.runAt}`,
        status: "pending",
        payload: {
          recurrence_id: input.recurrenceId,
          phone: input.phone,
          ...(input.channel ? { channel: input.channel } : {}),
          ...(input.label ? { label: input.label } : {}),
        },
      },
      { onConflict: "idempotency_key", ignoreDuplicates: true },
    )
    .select("id")
    .maybeSingle();
  if (error) {
    if (error.code === "23505") return { id: null, inserted: false };
    throw new Error(error.message);
  }
  return { id: (data as { id?: string } | null)?.id ?? null, inserted: Boolean(data) };
}

export async function listRecurringTasks(phone: string): Promise<RecurringTask[]> {
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(phone);
  const { data, error } = await getSupabaseAdmin()
    .from("recurring_tasks")
    .select("id, user_id, title, rule, timezone, status, next_run_at, last_run_at, source, created_at")
    .eq("user_id", user.id)
    .in("status", ["active", "paused"])
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as RecurringRow[])
    .map(mapRecurringRow)
    .filter((task): task is RecurringTask => task !== null);
}

export interface CancelRecurringInput {
  phone: string;
  id?: string;
  query?: string;
  all?: boolean;
}

/** Cancels matching active/paused routines for one user and their pending jobs. */
export async function cancelRecurringTasks(
  input: CancelRecurringInput,
): Promise<{ cancelled: RecurringTask[] }> {
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(input.phone);
  const tasks = await listRecurringTasks(input.phone);
  const query = input.query?.trim().toLowerCase() ?? "";
  const matches = input.all
    ? tasks
    : tasks.filter((task) => {
        if (input.id && task.id === input.id) return true;
        if (query && task.title.toLowerCase().includes(query)) return true;
        return false;
      });
  if (matches.length === 0) return { cancelled: [] };
  await cancelRecurringRows(user.id, matches.map((task) => task.id));
  return { cancelled: matches };
}

export async function cancelAllRecurringTasks(userId: string): Promise<number> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("recurring_tasks")
    .select("id")
    .eq("user_id", userId)
    .in("status", ["active", "paused"]);
  if (error) throw new Error(error.message);
  const ids = ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  if (ids.length === 0) return 0;
  await cancelRecurringRows(userId, ids);
  return ids.length;
}

async function cancelRecurringRows(userId: string, ids: string[]): Promise<void> {
  const admin = getSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const { error } = await admin
    .from("recurring_tasks")
    .update({ status: "cancelled", updated_at: nowIso })
    .eq("user_id", userId)
    .in("id", ids);
  if (error) throw new Error(error.message);
  for (const id of ids) {
    const { error: jobError } = await admin
      .from("scheduled_jobs")
      .update({ status: "cancelled", updated_at: nowIso })
      .eq("status", "pending")
      .contains("payload", { recurrence_id: id });
    if (jobError) throw new Error(jobError.message);
  }
}

export interface RecurringTaskState {
  id: string;
  user_id: string;
  title: string;
  rule: RecurrenceRule;
  timezone: string;
  status: string;
  next_run_at?: string | null;
}

export interface RecurringSentRecord {
  userId: string;
  recurrenceId: string;
  title: string;
  phone: string;
  text: string;
  /** Meta ids of the chunks the sender accepted (usually one). */
  waMessageIds: string[];
  traceId: string;
}

export interface RecurringContext {
  getTask(id: string): Promise<RecurringTaskState | null>;
  getUserPhone(userId: string): Promise<string | null>;
  enqueueNext(input: {
    recurrenceId: string;
    userId: string;
    phone: string;
    runAt: string;
    label?: string;
    channel?: ReminderChannel;
  }): Promise<void>;
  updateAfterRun?(id: string, patch: { lastRunAt: string; nextRunAt: string }): Promise<void>;
  send(input: {
    to: string;
    text: string;
    title: string;
    userId: string;
    dedupeKey?: string;
    channel?: ReminderChannel;
  }): Promise<string[] | void>;
  /** Best-effort persistence of the sent reminder (never blocks delivery). */
  recordSent?(input: RecurringSentRecord): Promise<void>;
  now?: () => Date;
}

export function recurrenceReminderText(task: { title: string; rule: RecurrenceRule }, label?: string): string {
  if (task.rule.type === "prayer" && label) {
    const base = task.title === "الصلاة" ? `حان وقت صلاة ${label}` : `${task.title} (${label})`;
    return `🕌 ${base}`;
  }
  return `⏰ تذكير: ${task.title}`;
}

export function createRecurringExecutor(context: RecurringContext): JobExecutor {
  return {
    async execute(job: DueJob): Promise<JobExecutionResult> {
      if (job.kind !== "recurring_reminder") {
        throw new Error(`Unsupported job kind: ${job.kind}`);
      }
      const recurrenceId =
        typeof job.payload.recurrence_id === "string" ? job.payload.recurrence_id : "";
      if (!recurrenceId) throw new Error("Missing recurrence_id in job payload.");

      const traceId = jobTraceId(job);
      const task = await context.getTask(recurrenceId);
      if (!task || task.status !== "active") return { traceId };
      const channel = jobReminderChannel(job.payload);

      const phone =
        (typeof job.payload.phone === "string" && job.payload.phone) ||
        (await context.getUserPhone(task.user_id));
      if (!phone) throw new Error("No WhatsApp number for this user.");

      const now = context.now?.() ?? new Date();
      const timezone = task.timezone || DEFAULT_TIMEZONE;
      const runAtMs = job.runAt ? Date.parse(job.runAt) : NaN;
      const base = Number.isFinite(runAtMs) && runAtMs <= now.getTime() ? new Date(runAtMs) : now;
      let next = nextOccurrenceDetail(task.rule, base, timezone);
      // A tick delayed past one or more occurrences skips the backlog.
      if (next.at.getTime() <= now.getTime()) {
        next = nextOccurrenceDetail(task.rule, now, timezone);
      }

      await context.enqueueNext({
        recurrenceId: task.id,
        userId: task.user_id,
        phone,
        runAt: next.at.toISOString(),
        ...(channel ? { channel } : {}),
        ...(next.label ? { label: next.label } : {}),
      });
      await context.updateAfterRun?.(task.id, {
        lastRunAt: now.toISOString(),
        nextRunAt: next.at.toISOString(),
      });

      const label = typeof job.payload.label === "string" ? job.payload.label : undefined;
      const text = recurrenceReminderText(task, label);
      const sent = await context.send({
        to: phone,
        title: task.title,
        text,
        userId: task.user_id,
        dedupeKey: `recurring:${job.id}`,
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
            userId: task.user_id,
            recurrenceId: task.id,
            title: task.title,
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

/** Small helper used by CLI/scripts and tests to preview the next occurrence. */
export function previewRecurrence(
  rule: RecurrenceRule,
  after: Date = new Date(),
  timezone: string = DEFAULT_TIMEZONE,
): { next: Date; description: string } {
  const normalized = normalizeRecurrenceRule(rule);
  return {
    next: nextOccurrence(normalized, after, timezone),
    description: describeRecurrence(normalized),
  };
}

export { formatLocalTime };
