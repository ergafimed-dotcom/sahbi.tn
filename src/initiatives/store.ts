/**
 * Supabase access for the initiative sweep.
 *
 * Candidates are conversations with a user message inside the 20-hour
 * window, deduplicated by user, enriched with balance, name, last topic and
 * one open task. Every query is bounded: the sweep runs on each job tick.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { InitiativeCandidate } from "./sweep";

export interface LoadInitiativeOptions {
  limit: number;
  windowHours: number;
  /** yyyy-mm-dd in Africa/Tunis. */
  tunisDay: string;
  now?: Date;
}

/** yyyy-mm-dd of a date in Tunisia (no DST). */
export function tunisDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Tunis",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

interface InitiativeRow {
  user_id: string;
  last_sent_at: string | null;
  sent_today: number;
  day: string;
  last_template: string | null;
  paused: boolean;
}

export async function loadInitiativeCandidates(
  admin: SupabaseClient,
  options: LoadInitiativeOptions,
): Promise<InitiativeCandidate[]> {
  const now = options.now ?? new Date();
  const since = new Date(now.getTime() - options.windowHours * 3_600_000).toISOString();

  // 1. Who wrote recently? Keep the latest user message per person.
  const { data: recent, error } = await admin
    .from("messages")
    .select("user_id, content, created_at")
    .eq("role", "user")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) throw new Error(error.message);

  const latest = new Map<string, { at: string; topic: string }>();
  for (const row of (recent ?? []) as Array<{
    user_id: string;
    content: string;
    created_at: string;
  }>) {
    if (!latest.has(row.user_id)) latest.set(row.user_id, { at: row.created_at, topic: row.content });
  }

  const ids = [...latest.keys()].slice(0, Math.max(1, options.limit));
  if (ids.length === 0) return [];

  const { data: userRows, error: usersError } = await admin
    .from("users")
    .select("id, phone")
    .in("id", ids);
  if (usersError) throw new Error(usersError.message);

  const phoneById = new Map(
    ((userRows ?? []) as Array<{ id: string; phone: string }>).map((row) => [row.id, row.phone]),
  );
  const phones = [...phoneById.values()];
  if (phones.length === 0) return [];

  const [initiativeRes, nameRes, taskRes, identityRes] = await Promise.all([
    admin
      .from("conversation_initiatives")
      .select("user_id, last_sent_at, sent_today, day, last_template, paused")
      .in("user_id", ids),
    admin
      .from("preferences")
      .select("user_id, value")
      .eq("key", "profile:name")
      .in("user_id", ids),
    admin
      .from("commitments")
      .select("user_id, title, due_at")
      .in("user_id", ids)
      .in("status", ["open", "waiting"])
      .order("due_at", { ascending: true, nullsFirst: false }),
    admin
      .from("account_identities")
      .select("phone, account_id")
      .in("phone", phones),
  ]);

  const initiatives = new Map(
    ((initiativeRes.data ?? []) as InitiativeRow[]).map((row) => [row.user_id, row]),
  );
  const names = new Map(
    ((nameRes.data ?? []) as Array<{ user_id: string; value: string }>).map((row) => [
      row.user_id,
      row.value,
    ]),
  );
  const tasks = new Map<string, string>();
  for (const row of (taskRes.data ?? []) as Array<{ user_id: string; title: string }>) {
    if (!tasks.has(row.user_id)) tasks.set(row.user_id, row.title);
  }

  // 2. Balance per phone (a user with 0 credits cannot answer: no initiative).
  const identities = (identityRes.data ?? []) as Array<{ phone: string; account_id: string }>;
  const accountIds = [...new Set(identities.map((row) => row.account_id))];
  const creditsById = new Map<string, number>();
  if (accountIds.length > 0) {
    const { data: accountRows } = await admin
      .from("accounts")
      .select("id, credits")
      .in("id", accountIds);
    for (const row of (accountRows ?? []) as Array<{ id: string; credits: number }>) {
      creditsById.set(row.id, row.credits);
    }
  }
  const creditsByPhone = new Map(
    identities.map((row) => [row.phone, creditsById.get(row.account_id) ?? 0]),
  );

  // 3. Last message of any role: the quiet-period check.
  const lastMessageById = new Map(
    await Promise.all(
      ids.map(async (id): Promise<[string, string | null]> => {
        const { data } = await admin
          .from("messages")
          .select("created_at")
          .eq("user_id", id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        return [id, (data as { created_at: string } | null)?.created_at ?? null];
      }),
    ),
  );

  return ids.flatMap((id) => {
    const phone = phoneById.get(id);
    const last = latest.get(id);
    if (!phone || !last) return [];
    const row = initiatives.get(id);
    return [
      {
        userId: id,
        phone,
        credits: creditsByPhone.get(phone) ?? 0,
        lastUserMessageAt: last.at,
        lastMessageAt: lastMessageById.get(id) ?? null,
        lastSentAt: row?.last_sent_at ?? null,
        sentToday: row && row.day === options.tunisDay ? row.sent_today : 0,
        lastTemplate: row?.last_template ?? null,
        paused: row?.paused ?? false,
        name: names.get(id) ?? null,
        topic: last.topic,
        task: tasks.get(id) ?? null,
      },
    ];
  });
}

/** Counts the initiative, remembers its template and logs it as a message. */
export async function recordInitiativeSent(
  admin: SupabaseClient,
  input: {
    userId: string;
    template: string;
    text: string;
    at: Date;
    tunisDay: string;
  },
): Promise<void> {
  const { data: current } = await admin
    .from("conversation_initiatives")
    .select("sent_today, day")
    .eq("user_id", input.userId)
    .maybeSingle();
  const row = current as { sent_today: number; day: string } | null;
  const sentToday = row && row.day === input.tunisDay ? row.sent_today + 1 : 1;

  const { error } = await admin.from("conversation_initiatives").upsert(
    {
      user_id: input.userId,
      last_sent_at: input.at.toISOString(),
      last_template: input.template,
      sent_today: sentToday,
      day: input.tunisDay,
      updated_at: input.at.toISOString(),
    },
    { onConflict: "user_id" },
  );
  if (error) throw new Error(error.message);

  // The initiative joins the conversation history so the brain sees it when
  // the user answers. Best effort: the message is already sent.
  await admin
    .from("messages")
    .insert({ user_id: input.userId, role: "assistant", content: input.text, model: "initiative" })
    .then(() => undefined, () => undefined);
}
