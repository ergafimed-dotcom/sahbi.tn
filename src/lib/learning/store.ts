/**
 * Supabase access for the learning loop (migration 0031).
 *
 * Reads use bounded PostgREST selects; every write goes through a
 * `security definer` RPC, so the app never sends free SQL and the tables stay
 * closed to anon/authenticated. The service-role client is created lazily so a
 * missing env var never breaks the build.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { getSupabaseAdmin } from "@/lib/supabase/client";

import {
  LEARNING_SIGNAL_TYPES,
  LESSON_CATEGORIES,
  type CompassRecord,
  type DistilledLesson,
  type LearningRunsDue,
  type LearningSignalDraft,
  type LearningSignalRow,
  type LearningSignalType,
  type LessonCategory,
  type StoredLesson,
} from "./contracts";

export interface AddSignalMeta {
  messageId?: string;
  source?: string;
}

export interface WriteCompassInput {
  compass: string;
  lessonsUsed: number;
  checksum: string;
  kind: "daily" | "weekly";
}

export interface LearningStore {
  addSignal(userId: string, draft: LearningSignalDraft, meta?: AddSignalMeta): Promise<void>;
  readSignals(sinceIso: string, limit: number): Promise<LearningSignalRow[]>;
  markProcessed(ids: readonly string[]): Promise<void>;
  upsertLesson(lesson: DistilledLesson): Promise<void>;
  readLessons(): Promise<StoredLesson[]>;
  retireLessons(ids: readonly string[]): Promise<void>;
  readCompass(): Promise<CompassRecord | null>;
  writeCompass(input: WriteCompassInput): Promise<number>;
  runsDue(): Promise<LearningRunsDue>;
}

const SIGNAL_SELECT = "id, user_id, signal_type, payload, created_at, processed_at";
const LESSON_SELECT =
  "id, category, lesson, signature, evidence_count, confidence_score, status, last_seen_at";

interface SignalRow {
  id: string;
  user_id: string;
  signal_type: string;
  payload: unknown;
  created_at: string;
  processed_at: string | null;
}

interface LessonRow {
  id: string;
  category: string;
  lesson: string;
  signature: string;
  evidence_count: number | string;
  confidence_score: number | string;
  status: string;
  last_seen_at: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asSignalType(value: string): LearningSignalType {
  return (LEARNING_SIGNAL_TYPES as readonly string[]).includes(value)
    ? (value as LearningSignalType)
    : "correction";
}

function asCategory(value: string): LessonCategory {
  return (LESSON_CATEGORIES as readonly string[]).includes(value)
    ? (value as LessonCategory)
    : "tone";
}

function mapSignal(row: SignalRow): LearningSignalRow {
  return {
    id: row.id,
    userId: row.user_id,
    type: asSignalType(row.signal_type),
    payload: asRecord(row.payload),
    createdAt: row.created_at,
    processedAt: row.processed_at,
  };
}

function mapLesson(row: LessonRow): StoredLesson {
  return {
    id: row.id,
    category: asCategory(row.category),
    lesson: row.lesson,
    signature: row.signature,
    evidence: asNumber(row.evidence_count, 1),
    confidence: asNumber(row.confidence_score, 0.5),
    status: row.status === "retired" ? "retired" : "active",
    lastSeenAt: row.last_seen_at,
  };
}

function mapCompass(value: unknown): CompassRecord | null {
  const record = asRecord(value);
  if (Object.keys(record).length === 0) return null;
  const raw = record.last_daily_run_at;
  return {
    compass: asString(record.compass),
    version: asNumber(record.version),
    lessonsUsed: asNumber(record.lessons_used),
    checksum: typeof record.checksum === "string" ? record.checksum : null,
    lastDailyRunAt: typeof raw === "string" ? raw : null,
    lastWeeklyRunAt:
      typeof record.last_weekly_run_at === "string" ? record.last_weekly_run_at : null,
  };
}

function mapDue(value: unknown): LearningRunsDue {
  const record = asRecord(value);
  return {
    dailyDue: record.daily_due === true,
    weeklyDue: record.weekly_due === true,
    lastDailyRunAt:
      typeof record.last_daily_run_at === "string" ? record.last_daily_run_at : null,
    lastWeeklyRunAt:
      typeof record.last_weekly_run_at === "string" ? record.last_weekly_run_at : null,
  };
}

export function createSupabaseLearningStore(client?: SupabaseClient): LearningStore {
  const admin = (): SupabaseClient => client ?? getSupabaseAdmin();

  return {
    async addSignal(userId, draft, meta = {}) {
      const { error } = await admin().rpc("learning_signal_add", {
        p_user_id: userId,
        p_signal_type: draft.type,
        p_fingerprint: draft.fingerprint,
        p_source: meta.source ?? "whatsapp",
        p_excerpt: draft.excerpt ?? null,
        p_payload: draft.payload,
        p_message_id: meta.messageId ?? null,
      });
      if (error) throw new Error(error.message);
    },

    async readSignals(sinceIso, limit) {
      const { data, error } = await admin()
        .from("sahbi_learning_signals")
        .select(SIGNAL_SELECT)
        .gte("created_at", sinceIso)
        .is("processed_at", null)
        .order("created_at", { ascending: true })
        .limit(Math.max(1, limit));
      if (error) throw new Error(error.message);
      return ((data ?? []) as unknown as SignalRow[]).map(mapSignal);
    },

    async markProcessed(ids) {
      if (ids.length === 0) return;
      const { error } = await admin()
        .from("sahbi_learning_signals")
        .update({ processed_at: new Date().toISOString() })
        .in("id", [...ids]);
      if (error) throw new Error(error.message);
    },

    async upsertLesson(lesson) {
      const { error } = await admin().rpc("learning_lessons_upsert", {
        p_category: lesson.category,
        p_lesson: lesson.lesson,
        p_signature: lesson.signature,
        p_confidence: lesson.confidence,
        p_evidence: lesson.evidence,
      });
      if (error) throw new Error(error.message);
    },

    async readLessons() {
      const { data, error } = await admin()
        .from("sahbi_distilled_lessons")
        .select(LESSON_SELECT)
        .order("last_seen_at", { ascending: false })
        .limit(500);
      if (error) throw new Error(error.message);
      return ((data ?? []) as unknown as LessonRow[]).map(mapLesson);
    },

    async retireLessons(ids) {
      if (ids.length === 0) return;
      const { error } = await admin()
        .from("sahbi_distilled_lessons")
        .update({ status: "retired", retired_at: new Date().toISOString() })
        .in("id", [...ids]);
      if (error) throw new Error(error.message);
    },

    async readCompass() {
      const { data, error } = await admin().rpc("learning_compass_get");
      if (error) throw new Error(error.message);
      return mapCompass(data);
    },

    async writeCompass(input) {
      const { data, error } = await admin().rpc("learning_compass_set", {
        p_compass: input.compass,
        p_lessons_used: input.lessonsUsed,
        p_checksum: input.checksum,
        p_kind: input.kind,
      });
      if (error) throw new Error(error.message);
      return asNumber(data, 0);
    },

    async runsDue() {
      const { data, error } = await admin().rpc("learning_runs_due");
      if (error) throw new Error(error.message);
      return mapDue(data);
    },
  };
}
