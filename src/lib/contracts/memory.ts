/**
 * Memory layer contracts: recent conversation, people graph, preferences.
 * Commitments live in ./commitments.ts.
 */

import type { MessageRole } from "./domain";

export interface ConversationTurn {
  id: string;
  user_id: string;
  role: MessageRole;
  content: string;
  trace_id: string;
  created_at: string;
}

export interface PersonProfile {
  id: string;
  user_id: string;
  display_name: string;
  /** Role or relationship: "client", "collègue", "famille"... */
  role?: string;
  preferences: string[];
  notes: string[];
  last_interaction_at: string | null;
  open_items: string[];
  created_at: string;
  updated_at: string;
}

/** Free-form user rule, e.g. key "quiet_hours" value "22:00-07:00". */
export interface Preference {
  user_id: string;
  key: string;
  value: string;
  updated_at: string;
}

/** Well-known preference keys shared across layers. */
export const PREFERENCE_KEYS = {
  quietHours: "quiet_hours",
  tone: "tone",
  language: "language",
  boundaries: "boundaries",
} as const;

export type PreferenceKey = (typeof PREFERENCE_KEYS)[keyof typeof PREFERENCE_KEYS];

/** Default quiet hours used by the scheduler when the user sets none. */
export const DEFAULT_QUIET_HOURS = { start: "22:00", end: "07:00" } as const;
