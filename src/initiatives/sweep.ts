/**
 * One initiative sweep: consider quiet conversations, apply the 20-hour and
 * daily rules, compose a varied message and send it. Dependencies are
 * injected so the whole sweep runs in tests without Supabase or Meta.
 */

import {
  canInitiate,
  composeInitiative,
  type InitiativeTemplates,
} from "./compose";

export interface InitiativeCandidate {
  userId: string;
  phone: string;
  /** Account balance: a user with no credits cannot answer, so no initiative. */
  credits: number;
  lastUserMessageAt: string;
  lastMessageAt: string | null;
  lastSentAt: string | null;
  sentToday: number;
  lastTemplate: string | null;
  /** Stopped from the admin dashboard for this conversation. */
  paused: boolean;
  name: string | null;
  /** Last user message excerpt for the topic template. */
  topic: string | null;
  /** One open commitment title, if any. */
  task: string | null;
}

export interface InitiativeSweepDeps {
  listCandidates(limit: number): Promise<InitiativeCandidate[]>;
  send(input: { to: string; text: string }): Promise<void>;
  recordSent(input: {
    userId: string;
    template: string;
    text: string;
    at: Date;
  }): Promise<void>;
  templates: InitiativeTemplates;
  now?: Date;
  limit?: number;
  /** Global switch from bot_config; false stops the whole sweep. */
  enabled?: boolean;
  windowHours?: number;
  quietMinutes?: number;
  dailyMax?: number;
  minGapHours?: number;
}

export interface InitiativeSweepSummary {
  considered: number;
  sent: number;
  skipped: number;
  failed: number;
}

/** Stable per conversation, changes every hour: varied but reproducible. */
function seedFor(userId: string, now: Date): number {
  let hash = 0;
  for (const char of userId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash + Math.floor(now.getTime() / 3_600_000);
}

export async function runInitiativeSweep(
  deps: InitiativeSweepDeps,
): Promise<InitiativeSweepSummary> {
  if (deps.enabled === false) {
    return { considered: 0, sent: 0, skipped: 0, failed: 0 };
  }

  const now = deps.now ?? new Date();
  const candidates = await deps.listCandidates(deps.limit ?? 10);
  const summary: InitiativeSweepSummary = {
    considered: candidates.length,
    sent: 0,
    skipped: 0,
    failed: 0,
  };

  for (const candidate of candidates) {
    const allowed = canInitiate({
      now,
      lastUserMessageAt: new Date(candidate.lastUserMessageAt),
      lastMessageAt: candidate.lastMessageAt ? new Date(candidate.lastMessageAt) : null,
      lastSentAt: candidate.lastSentAt ? new Date(candidate.lastSentAt) : null,
      sentToday: candidate.sentToday,
      windowHours: deps.windowHours,
      quietMinutes: deps.quietMinutes,
      dailyMax: deps.dailyMax,
      minGapHours: deps.minGapHours,
    });

    if (candidate.credits < 1 || candidate.paused || !allowed) {
      summary.skipped += 1;
      continue;
    }

    const composed = composeInitiative({
      name: candidate.name ?? "صاحبي",
      topic: candidate.topic,
      task: candidate.task,
      lastTemplate: candidate.lastTemplate,
      templates: deps.templates,
      seed: seedFor(candidate.userId, now),
    });

    if (!composed) {
      summary.skipped += 1;
      continue;
    }

    try {
      await deps.send({ to: candidate.phone, text: composed.text });
      await deps.recordSent({
        userId: candidate.userId,
        template: composed.template,
        text: composed.text,
        at: now,
      });
      summary.sent += 1;
    } catch {
      // One failed send never stops the sweep.
      summary.failed += 1;
    }
  }

  return summary;
}
