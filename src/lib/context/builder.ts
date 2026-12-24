/**
 * Unified context builder: ONE function that assembles everything the brain
 * may know before it answers a WhatsApp message.
 *
 * It replaces the old local `data/discuss/<phone>.md` file: short-term memory
 * is now the durable `messages` table (per user id, never per machine), and it
 * adds the deterministic action ledger and pending approvals so the model
 * cannot deny a real action or invent one.
 *
 * Pure by construction (store injected): unit tests run without Supabase.
 */

import type { ActionLog } from "@/lib/actions/ledger";
import { formatActionLine } from "@/lib/actions/ledger";
import type { GeminiTurn } from "@/lib/contracts/gemini";

/** Short-term window: last N raw messages (≈ 6 exchanges), per requirement. */
export const CONTEXT_MESSAGE_LIMIT = 12;
/** Never inject more actions than this: the ledger stays a hint, not a log. */
export const CONTEXT_ACTION_LIMIT = 5;

export interface ContextMessage {
  role: "user" | "assistant";
  content: string;
  wa_message_id?: string | null;
}

export interface ContextPreference {
  key: string;
  value: string;
}

export interface ContextTask {
  title: string;
  due_at: string | null;
}

export interface ContextApproval {
  action_type: string;
  preview_summary: string;
}

/** Everything the builder needs; implemented against Supabase in prod. */
export interface ContextStore {
  recentMessages(userId: string, limit: number): Promise<ContextMessage[]>;
  preferences(userId: string): Promise<ContextPreference[]>;
  openTasks(userId: string): Promise<ContextTask[]>;
  recentActions(userId: string, limit: number): Promise<ActionLog[]>;
  pendingApprovals(userId: string): Promise<ContextApproval[]>;
}

export interface TurnContext {
  /** Chronological Gemini turns (assistant -> "model", alternation fixed later). */
  history: GeminiTurn[];
  /** Durable block appended to the system prompt ("" when nothing to say). */
  durable: string;
  /** The ledger rows themselves, for callers that need them. */
  actions: ActionLog[];
  /**
   * Sub-queries that failed this turn. A failure is NOT "no data": the
   * prompt tells the model not to deny a memory or an action just because a
   * transient query failed.
   */
  degraded: string[];
}

function shortDate(value: string | null): string {
  return value ? value.slice(0, 16).replace("T", " ") : "";
}

/** Builds the durable-memory text block from raw rows (pure). */
export function formatDurableBlock(input: {
  name?: string | null;
  preferences: ContextPreference[];
  tasks: ContextTask[];
  actions: ActionLog[];
  approvals: ContextApproval[];
}): string {
  const parts: string[] = [];

  if (input.name) {
    parts.push(
      `اسم المستخدم المعتمد: ${input.name}. نادِه باسمه أحياناً بلطف، بلا إفراط. إذا صحّح اسمه في رسالة، آخر اسم قاله هو الصحيح: اعتمده فوراً وما تعاودش الاسم القديم، واحفظه بـ sahbi_memory_save (kind=preference, key=profile:name).`,
    );
  }

  const memos = input.preferences
    .filter((pref) => pref.key.startsWith("memo:"))
    .slice(0, 8)
    .map((pref) => pref.value.slice(0, 200));
  if (memos.length > 0) {
    parts.push(`ما تتفكر من المستخدم: ${memos.join(" | ")}`);
  }

  // Preferences saved by tools with their own key (e.g. `langue`,
  // `ville`) used to be invisible: only `memo:*` was read. Internal
  // `profile:*` flags (friendship_told...) stay hidden.
  const extraPreferences = input.preferences
    .filter(
      (pref) =>
        !pref.key.startsWith("memo:") &&
        !pref.key.startsWith("profile:") &&
        !pref.key.startsWith("internal:") &&
        pref.value.trim().length > 0,
    )
    .slice(0, 8)
    .map((pref) => `${pref.key.slice(0, 40)} = ${pref.value.slice(0, 160)}`);
  if (extraPreferences.length > 0) {
    parts.push(
      `تفضيلات محفوظة (استعملها عند الحاجة، بلا ما تكرّرها في كل رد): ${extraPreferences.join(" | ")}`,
    );
  }

  if (input.tasks.length > 0) {
    parts.push(
      `مهام مفتوحة (تابعها حتى تكمل ولا يلغيها المستخدم): ${input.tasks
        .slice(0, 6)
        .map((task, i) => `${i + 1}) ${task.title}${task.due_at ? ` (${shortDate(task.due_at)})` : ""}`)
        .join(" ; ")}`,
    );
  }

  if (input.actions.length > 0) {
    parts.push(
      `آخر الأفعال الحقيقية المنفذة (حقيقة من السجل، لا تنكرها ولا تخترع غيرها):\n${input.actions
        .slice(0, CONTEXT_ACTION_LIMIT)
        .map(formatActionLine)
        .join("\n")}`,
    );
  }

  if (input.approvals.length > 0) {
    parts.push(
      `بانتظار تأكيد صريح من المستخدم (لا تنفذها قبل ذلك): ${input.approvals
        .map((approval) => `«${approval.preview_summary}»`)
        .join(" ; ")}`,
    );
  }

  return parts.join("\n");
}

/**
 * Loads one user's turn context. A failing sub-query degrades to empty
 * instead of blocking the reply: context is helpful, never load-bearing.
 */
export async function buildTurnContext(input: {
  store: ContextStore;
  userId: string;
  messageLimit?: number;
  actionLimit?: number;
  /** The inbound message already attributed to this turn (avoid duplicating it). */
  excludeWaMessageId?: string | null;
}): Promise<TurnContext> {
  const messageLimit = Math.max(2, Math.min(30, input.messageLimit ?? CONTEXT_MESSAGE_LIMIT));
  const actionLimit = Math.max(1, Math.min(CONTEXT_ACTION_LIMIT, input.actionLimit ?? CONTEXT_ACTION_LIMIT));

  // A failure is recorded, not silently turned into "no data": the prompt
  // uses `degraded` to avoid denying a real memory/action on a blip.
  const degraded: string[] = [];
  const load = async <T>(label: string, task: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await task;
    } catch {
      degraded.push(label);
      return fallback;
    }
  };

  const [messages, preferences, tasks, actions, approvals] = await Promise.all([
    load("الرسائل الأخيرة", input.store.recentMessages(input.userId, messageLimit), [] as ContextMessage[]),
    load("التفضيلات", input.store.preferences(input.userId), [] as ContextPreference[]),
    load("المهام المفتوحة", input.store.openTasks(input.userId), [] as ContextTask[]),
    load("سجل الأفعال", input.store.recentActions(input.userId, actionLimit), [] as ActionLog[]),
    load("الموافقات المعلّقة", input.store.pendingApprovals(input.userId), [] as ContextApproval[]),
  ]);

  const filtered = input.excludeWaMessageId
    ? messages.filter((message) => message.wa_message_id !== input.excludeWaMessageId)
    : messages;

  const history: GeminiTurn[] = filtered
    .filter((message) => message.content.trim().length > 0)
    .map((message) => ({
      role: message.role === "assistant" ? "model" : "user",
      text: message.content,
    }));

  const name = preferences.find((pref) => pref.key === "profile:name")?.value ?? null;

  return {
    history,
    durable: formatDurableBlock({ name, preferences, tasks, actions, approvals }),
    actions,
    degraded,
  };
}
