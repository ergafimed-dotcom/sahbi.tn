/**
 * Follow-up on long tasks (durable check-ins).
 *
 * A long task is never "I'll get back to you" without a real record: one
 * `follow_up` job per check-in, claimed by the durable job loop. The first
 * check-in is planned 5 minutes after the task is queued, then the remaining
 * delay is re-estimated from the progress actually observed (3 minutes when
 * it moves, 7 when nothing changed, 15 when it looks stuck or after several
 * cycles), capped at FOLLOW_UP_MAX_CYCLES.
 *
 * The queueing side is `follow-up-queue.ts`: it refuses to write a job when no
 * frequent-enough tick exists, so the bot never promises a check-in it cannot
 * perform. Every message here avoids fake clock times: a delay is only
 * promised when the next job was really scheduled.
 */

export const FOLLOW_UP_FIRST_DELAY_MS = 5 * 60_000;
export const FOLLOW_UP_QUICK_DELAY_MS = 3 * 60_000;
export const FOLLOW_UP_NORMAL_DELAY_MS = 7 * 60_000;
export const FOLLOW_UP_SLOW_DELAY_MS = 15 * 60_000;
/** Hard stop: after this many check-ins the user gets one final honest line. */
export const FOLLOW_UP_MAX_CYCLES = 8;

export type FollowUpProgress = "none" | "some" | "stuck";

export type FollowUpTargetKind = "job" | "commitment" | "action";

export interface FollowUpTarget {
  kind: FollowUpTargetKind;
  id: string;
}

/**
 * Observed state of the followed task. `untrackable` is a first-class answer:
 * no completion record exists, so no deadline may be invented.
 */
export type FollowUpTargetState =
  | { status: "done"; result?: string }
  | { status: "failed"; reason?: string }
  | { status: "cancelled" }
  | { status: "untrackable" }
  | { status: "pending"; progress?: FollowUpProgress };

export interface FollowUpNextJob {
  userId: string;
  phone: string;
  target: FollowUpTarget;
  label: string;
  /** 1-based number of the check-in being queued. */
  nextCycle: number;
  runAt: string;
  progress: FollowUpProgress;
}

export interface FollowUpContext {
  getTargetState(target: FollowUpTarget): Promise<FollowUpTargetState>;
  send(input: { to: string; text: string }): Promise<void>;
  /** Persists the next check-in (idempotent per cycle). */
  scheduleNext(
    input: FollowUpNextJob,
  ): Promise<{ scheduled: boolean; reason?: string }>;
  /** Injected clock (tests); defaults to now. */
  now?(): Date;
}

export function isFollowUpProgress(value: unknown): value is FollowUpProgress {
  return value === "none" || value === "some" || value === "stuck";
}

/**
 * Remaining delay after a check-in. Progress ordering: something moved ->
 * shortest wait; nothing observed -> middle; stuck or late cycles -> longest.
 * Pure, clamped, never negative.
 */
export function estimateNextDelayMs(
  progress: FollowUpProgress = "none",
  cycle = 1,
): number {
  const safeCycle = Number.isFinite(cycle) ? Math.max(1, Math.floor(cycle)) : 1;
  if (progress === "some") return FOLLOW_UP_QUICK_DELAY_MS;
  if (progress === "stuck" || safeCycle >= 5) return FOLLOW_UP_SLOW_DELAY_MS;
  return FOLLOW_UP_NORMAL_DELAY_MS;
}

const TARGET_ID = /^[A-Za-z0-9:_-]{1,128}$/;
const TARGET_KINDS: readonly FollowUpTargetKind[] = ["job", "commitment", "action"];

/** Defensive target extraction; null when the shape is not usable. */
export function parseFollowUpTarget(value: unknown): FollowUpTarget | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const kind = record.kind;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  if (!TARGET_KINDS.includes(kind as FollowUpTargetKind)) return null;
  if (!TARGET_ID.test(id)) return null;
  return { kind: kind as FollowUpTargetKind, id };
}

/** Stable id of a target, used in the per-cycle idempotency key. */
export function followUpTargetKey(target: FollowUpTarget): string {
  return `${target.kind}:${target.id}`;
}

/** Short, single-line label safe to paste in a WhatsApp message. */
export function cleanFollowUpLabel(label: unknown): string {
  const raw = typeof label === "string" ? label : "";
  const trimmed = raw.replace(/\s+/g, " ").trim();
  if (!trimmed) return "المهمة";
  return Array.from(trimmed).slice(0, 60).join("");
}

export function composeDone(input: { label: string; result?: string }): string {
  const result = input.result?.trim();
  return result ? `✅ ${input.label} كملت:\n${result}` : `✅ ${input.label} كملت.`;
}

export function composeFailed(input: { label: string; reason?: string }): string {
  const reason = input.reason?.trim();
  return reason
    ? `❌ ${input.label} ما نجحتش:\n${reason}`
    : `❌ ${input.label} ما نجحتش.`;
}

export function composeCancelled(label: string): string {
  return `⏹️ ${label} توقفت.`;
}

export function composeUntrackable(label: string): string {
  return `ما عنديش تتبّع حقيقي لـ${label}، ما ننجمش نأكدلك وين وصلت بلا ما نخمّن.`;
}

export function composeFinal(label: string): string {
  return `⏳ ${label} مازالت ما كملتش بعد كل هاذي المتابعة. اكتبلي كي تحب ونعاود نشوف الحالة.`;
}

/** Check-in text: a next delay is mentioned only when it was really queued. */
export function composeCheckIn(input: { label: string; scheduled: boolean }): string {
  return input.scheduled
    ? `⏳ ${input.label} مازالت تكمل. نتفقّدها مرة أخرى ونرجعلك بالنتيجة كي تكمل.`
    : `⏳ ${input.label} مازالت تكمل، أما ما عنديش جدولة تفقّد توّة. اكتبلي كي تحب ونشوفلك الحالة.`;
}

interface FollowUpPayload {
  userId: string;
  phone: string;
  target: FollowUpTarget;
  label: string;
  cycle: number;
}

function parsePayload(payload: Record<string, unknown>): FollowUpPayload {
  const userId = typeof payload.user_id === "string" ? payload.user_id.trim() : "";
  const phone = typeof payload.phone === "string" ? payload.phone.trim() : "";
  const target = parseFollowUpTarget(payload.target);
  const cycleRaw = Number(payload.cycle);
  const cycle = Number.isFinite(cycleRaw) && cycleRaw >= 1 ? Math.floor(cycleRaw) : 1;
  if (!userId || !phone || !target) throw new Error("Invalid follow_up payload.");
  return {
    userId,
    phone,
    target,
    label: cleanFollowUpLabel(payload.label),
    cycle,
  };
}

export interface FollowUpJobLike {
  kind: string;
  payload: Record<string, unknown>;
}

/**
 * Executes one check-in:
 *   done                -> deliver the result, stop,
 *   failed/cancelled    -> honest line, stop,
 *   untrackable        -> say so plainly, stop (never invent a deadline),
 *   pending            -> queue the next cycle (idempotent) and reassure,
 *   max cycles         -> one final honest line, stop.
 */
export function createFollowUpExecutor(context: FollowUpContext) {
  return {
    async execute(job: FollowUpJobLike): Promise<void> {
      if (job.kind !== "follow_up") {
        throw new Error(`Unsupported follow-up job kind: ${job.kind}`);
      }
      const { userId, phone, target, label, cycle } = parsePayload(job.payload);
      const state = await context.getTargetState(target);

      if (state.status === "done") {
        await context.send({ to: phone, text: composeDone({ label, result: state.result }) });
        return;
      }
      if (state.status === "failed") {
        await context.send({ to: phone, text: composeFailed({ label, reason: state.reason }) });
        return;
      }
      if (state.status === "cancelled") {
        await context.send({ to: phone, text: composeCancelled(label) });
        return;
      }
      if (state.status === "untrackable") {
        await context.send({ to: phone, text: composeUntrackable(label) });
        return;
      }

      if (cycle >= FOLLOW_UP_MAX_CYCLES) {
        await context.send({ to: phone, text: composeFinal(label) });
        return;
      }

      const progress = state.progress ?? "none";
      const delayMs = estimateNextDelayMs(progress, cycle);
      const runAt = new Date((context.now?.() ?? new Date()).getTime() + delayMs).toISOString();
      // Queue first: the message may only promise a check-in that exists.
      const next = await context.scheduleNext({
        userId,
        phone,
        target,
        label,
        nextCycle: cycle + 1,
        runAt,
        progress,
      });
      await context.send({
        to: phone,
        text: composeCheckIn({ label, scheduled: next.scheduled }),
      });
    },
  };
}
