/**
 * Deterministic Telegram commands (`/help`, `/reminders`, `/tasks`).
 *
 * Slash commands must never reach the brain: a raw `/reminders` is not a
 * natural-language question and the model answers it unpredictably. Listing
 * reminders here is free, fast and uses the same stores as the WhatsApp/MCP
 * tools (`commitments` + `recurring_tasks`).
 */

import { describeRecurrence } from "@/jobs/recurrence";
import { listRecurringTasks } from "@/jobs/recurring-tasks";
import { createSupabaseMemoryService } from "@/memory";
import { formatReminderTime } from "@/whatsapp/reminders";

export const TELEGRAM_REMINDERS_LIMIT = 15;

/** First token of a message, lowercased, with the `@botname` suffix removed. */
export function parseTelegramCommand(text: string): string {
  const first = text.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return first.split("@")[0] ?? "";
}

export function isTelegramCommand(text: string, ...names: string[]): boolean {
  return names.includes(parseTelegramCommand(text));
}

export interface TelegramReminderItem {
  title: string;
  dueAt: string | null;
}

export interface TelegramRoutineItem {
  title: string;
  schedule: string;
  nextRunAt: string | null;
  status?: "active" | "paused";
}

export const TELEGRAM_REMINDERS_EMPTY_TEXT = [
  "ما عندكش تذكيرات ولا روتينات مسجّلة توّة.",
  "قولّي مثلاً: «ذكّرني غدوة الساعة 9...» ولا «كل يوم الساعة 7...» وأنا نبرمجهم.",
].join("\n");

function formatWhen(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return formatReminderTime(date);
}

function cleanTitle(title: string): string {
  const clean = title.replace(/\s+/g, " ").trim();
  return clean.length > 100 ? `${clean.slice(0, 97)}…` : clean;
}

export function formatTelegramReminders(input: {
  tasks: readonly TelegramReminderItem[];
  routines: readonly TelegramRoutineItem[];
}): string {
  const tasks = input.tasks.slice(0, TELEGRAM_REMINDERS_LIMIT);
  const routines = input.routines.slice(0, TELEGRAM_REMINDERS_LIMIT);
  if (tasks.length === 0 && routines.length === 0) return TELEGRAM_REMINDERS_EMPTY_TEXT;

  const lines: string[] = [];
  if (tasks.length > 0) {
    lines.push("⏰ تذكيراتك الجاية:");
    for (const task of tasks) {
      const when = formatWhen(task.dueAt);
      lines.push(`• ${when ? `${when} — ` : ""}${cleanTitle(task.title)}`);
    }
    if (input.tasks.length > tasks.length) {
      lines.push(`• ... وزيد ${input.tasks.length - tasks.length} تذكير آخر`);
    }
  }
  if (routines.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push("🔁 روتيناتك:");
    for (const routine of routines) {
      const next = formatWhen(routine.nextRunAt);
      const paused = routine.status === "paused" ? " · موقّف مؤقتاً" : "";
      const suffix = next ? ` (الجاية: ${next})` : "";
      lines.push(`• ${cleanTitle(routine.title)} — ${routine.schedule}${paused}${suffix}`);
    }
    if (input.routines.length > routines.length) {
      lines.push(`• ... وزيد ${input.routines.length - routines.length} روتين آخر`);
    }
  }
  lines.push("");
  lines.push("باش تبدّل ولا تلغي، احكي معايا عادي: «حيّد تذكير...» ولا «وقّف روتين...».");
  return lines.join("\n");
}

/** Reads the same stores as `sahbi_task_list` / `sahbi_recurring_list`. */
export async function buildTelegramRemindersText(input: {
  userId: string;
  phone: string;
}): Promise<string> {
  const memory = createSupabaseMemoryService();
  const [commitments, routines] = await Promise.all([
    memory.commitments.list(input.userId),
    listRecurringTasks(input.phone),
  ]);
  const tasks = commitments
    .filter(
      (item) =>
        item.direction === "reminder" &&
        item.due_at !== null &&
        (item.status === "open" || item.status === "waiting" || item.status === "snoozed"),
    )
    .map((item) => ({ title: item.title, dueAt: item.due_at }));
  const routineItems = routines.map((task) => ({
    title: task.title,
    schedule: describeRecurrence(task.rule),
    nextRunAt: task.next_run_at,
    status: task.status === "paused" ? ("paused" as const) : ("active" as const),
  }));
  return formatTelegramReminders({ tasks, routines: routineItems });
}
