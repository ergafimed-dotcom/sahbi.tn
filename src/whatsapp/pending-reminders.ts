/**
 * A reminder OFFER waiting for the user's explicit yes.
 *
 * After reading a document Sahbi suggests a reminder but never creates it on
 * its own: this short-lived per-phone marker holds the offer (title + dueAt)
 * until the user answers "نعم تذكير" (or the offer expires).
 */

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface PendingReminder {
  title: string;
  /** ISO due date of the reminder job (already offset before the deadline). */
  dueAt: string;
  createdAt: string;
}

export const PENDING_REMINDER_TTL_MS = 24 * 60 * 60 * 1000;

export function pendingReminderDir(baseDir = process.cwd()): string {
  return join(baseDir, "data", "pending-reminders");
}

export function pendingReminderFile(phone: string, baseDir = process.cwd()): string {
  const digits = phone.replace(/\D/g, "") || "unknown";
  return join(pendingReminderDir(baseDir), `${digits}.json`);
}

export async function savePendingReminder(
  phone: string,
  input: { title: string; dueAt: string },
  baseDir = process.cwd(),
): Promise<void> {
  await mkdir(pendingReminderDir(baseDir), { recursive: true });
  const payload: PendingReminder = {
    title: input.title.slice(0, 120),
    dueAt: input.dueAt,
    createdAt: new Date().toISOString(),
  };
  await writeFile(pendingReminderFile(phone, baseDir), JSON.stringify(payload), "utf8");
}

export async function loadPendingReminder(
  phone: string,
  baseDir = process.cwd(),
  now = Date.now(),
): Promise<PendingReminder | null> {
  let raw: string;
  try {
    raw = await readFile(pendingReminderFile(phone, baseDir), "utf8");
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<PendingReminder>;
    if (typeof parsed.title !== "string" || typeof parsed.dueAt !== "string") return null;
    if (typeof parsed.createdAt !== "string") return null;
    const at = Date.parse(parsed.createdAt);
    if (!Number.isFinite(at) || now - at > PENDING_REMINDER_TTL_MS) return null;
    return { title: parsed.title, dueAt: parsed.dueAt, createdAt: parsed.createdAt };
  } catch {
    return null;
  }
}

export async function clearPendingReminder(
  phone: string,
  baseDir = process.cwd(),
): Promise<void> {
  await rm(pendingReminderFile(phone, baseDir), { force: true });
}
