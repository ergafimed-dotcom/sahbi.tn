/**
 * Persistence ports. These interfaces are the ONLY way the remaining
 * Supabase-backed layers talk to each other:
 *   memory -> src/memory/
 */

import type { ActionApproval } from "./approvals";
import type { Commitment } from "./commitments";
import type { User } from "./domain";
import type { ConversationTurn, PersonProfile, Preference } from "./memory";

export interface AccountRepository {
  /** Creates the user on first contact; phone is the stable identity. */
  getOrCreateByPhone(phone: string): Promise<User>;
  getById(userId: string): Promise<User | null>;
  setPlan(userId: string, plan: User["plan"]): Promise<User | null>;
}

export interface ConversationRepository {
  append(input: {
    user_id: string;
    role: "user" | "assistant";
    content: string;
    trace_id: string;
  }): Promise<ConversationTurn>;
  recent(user_id: string, limit: number): Promise<ConversationTurn[]>;
  clear(user_id: string): Promise<number>;
}

export interface PeopleRepository {
  upsert(
    input: Omit<PersonProfile, "id" | "created_at" | "updated_at"> & { id?: string },
  ): Promise<PersonProfile>;
  list(user_id: string, query?: string): Promise<PersonProfile[]>;
  get(user_id: string, id: string): Promise<PersonProfile | null>;
  remove(user_id: string, id: string): Promise<boolean>;
}

export type CommitmentPatch = Partial<
  Pick<
    Commitment,
    "title" | "person_ref" | "direction" | "due_at" | "status" | "snoozed_until"
  >
>;

export interface CommitmentRepository {
  create(input: {
    user_id: string;
    title: string;
    person_ref?: string;
    direction: Commitment["direction"];
    due_at?: string | null;
    source_context: string;
  }): Promise<Commitment>;
  update(user_id: string, id: string, patch: CommitmentPatch): Promise<Commitment | null>;
  get(user_id: string, id: string): Promise<Commitment | null>;
  list(
    user_id: string,
    filter?: { status?: Commitment["status"]; dueBefore?: string },
  ): Promise<Commitment[]>;
  remove(user_id: string, id: string): Promise<boolean>;
}

export interface PreferenceRepository {
  list(user_id: string): Promise<Preference[]>;
  get(user_id: string, key: string): Promise<Preference | null>;
  set(user_id: string, key: string, value: string): Promise<Preference>;
  remove(user_id: string, key: string): Promise<boolean>;
}

/** Aggregated persistence ports for the memory layer. */
export interface MemoryService {
  accounts: AccountRepository;
  conversation: ConversationRepository;
  people: PeopleRepository;
  commitments: CommitmentRepository;
  preferences: PreferenceRepository;
}

/** Human-in-the-loop persistence + status transitions. */
export interface ApprovalService {
  request(input: {
    user_id: string;
    action_type: ActionApproval["action_type"];
    preview_summary: string;
    expires_at: string;
    action_payload?: Record<string, unknown>;
  }): Promise<ActionApproval>;
  get(user_id: string, approval_id: string): Promise<ActionApproval | null>;
  /** Most recent pending approval for a user, used to interpret "yes"/"no". */
  findPending(user_id: string): Promise<ActionApproval | null>;
  resolve(
    user_id: string,
    approval_id: string,
    status: "approved" | "rejected",
  ): Promise<ActionApproval | null>;
  /** Marks overdue pending approvals as expired; returns how many. */
  expire(now: string): Promise<number>;
}
