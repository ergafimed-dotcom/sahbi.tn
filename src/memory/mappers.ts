/**
 * Runtime-validated mappers between Postgres (snake_case) rows and the shared
 * contracts. PostgREST returns `unknown`-ish JSON, so every row crossing this
 * boundary is parsed with zod before it reaches the rest of the app.
 *
 * Invalid rows become AppError("DB_ERROR") - never a raw zod error and never a
 * partially-shaped object.
 */

import {
  APPROVAL_ACTION_TYPES,
  APPROVAL_STATUSES,
  AppError,
  COMMITMENT_DIRECTIONS,
  COMMITMENT_STATUSES,
  MESSAGE_ROLES,
  PLANS,
  type ActionApproval,
  type Commitment,
  type ConversationTurn,
  type PersonProfile,
  type Preference,
  type User,
} from "@/lib/contracts";
import { z } from "zod";

const id = z.string().min(1);
const timestamp = z.string().min(1);
const textList = z
  .array(z.string())
  .nullish()
  .transform((value) => value ?? []);
const jsonObject = z.record(z.string(), z.unknown());

const userRowSchema = z.object({
  id,
  phone: z.string().min(1),
  plan: z.enum(PLANS),
  created_at: timestamp,
});

const messageRowSchema = z.object({
  id,
  user_id: id,
  role: z.enum(MESSAGE_ROLES),
  content: z.string(),
  trace_id: z.string().nullish(),
  created_at: timestamp,
});

const personRowSchema = z.object({
  id,
  user_id: id,
  display_name: z.string().min(1),
  role: z.string().nullish(),
  preferences: textList,
  notes: textList,
  last_interaction_at: timestamp.nullish(),
  open_items: textList,
  created_at: timestamp,
  updated_at: timestamp,
});

const commitmentRowSchema = z.object({
  id,
  user_id: id,
  title: z.string().min(1),
  person_ref: id.nullish(),
  direction: z.enum(COMMITMENT_DIRECTIONS),
  due_at: timestamp.nullish(),
  status: z.enum(COMMITMENT_STATUSES),
  source_context: z.string(),
  snoozed_until: timestamp.nullish(),
  created_at: timestamp,
  updated_at: timestamp,
});

const preferenceRowSchema = z.object({
  user_id: id,
  key: z.string().min(1),
  value: z.string(),
  updated_at: timestamp,
});

const approvalRowSchema = z.object({
  approval_id: id,
  user_id: id,
  action_type: z.enum(APPROVAL_ACTION_TYPES),
  preview_summary: z.string(),
  expires_at: timestamp,
  status: z.enum(APPROVAL_STATUSES),
  action_payload: jsonObject.nullish(),
  created_at: timestamp,
  resolved_at: timestamp.nullish(),
});

function invalidRow(entity: string, issues: z.ZodError): AppError {
  return new AppError("DB_ERROR", `Invalid ${entity} row returned by the database.`, {
    context: {
      entity,
      fields: issues.issues.map((issue) => issue.path.join(".")).filter(Boolean),
    },
  });
}

function parseRow<T>(schema: z.ZodType<T>, row: unknown, entity: string): T {
  const parsed = schema.safeParse(row);
  if (!parsed.success) throw invalidRow(entity, parsed.error);
  return parsed.data;
}

export function mapUserRow(row: unknown): User {
  const parsed = parseRow(userRowSchema, row, "users");
  return {
    id: parsed.id,
    phone: parsed.phone,
    plan: parsed.plan,
    createdAt: parsed.created_at,
  };
}

export function mapMessageRow(row: unknown): ConversationTurn {
  const parsed = parseRow(messageRowSchema, row, "messages");
  return {
    id: parsed.id,
    user_id: parsed.user_id,
    role: parsed.role,
    content: parsed.content,
    // Legacy rows inserted before 0002 have no trace id.
    trace_id: parsed.trace_id ?? "",
    created_at: parsed.created_at,
  };
}

export function mapPersonRow(row: unknown): PersonProfile {
  const parsed = parseRow(personRowSchema, row, "people");
  const profile: PersonProfile = {
    id: parsed.id,
    user_id: parsed.user_id,
    display_name: parsed.display_name,
    preferences: parsed.preferences,
    notes: parsed.notes,
    last_interaction_at: parsed.last_interaction_at ?? null,
    open_items: parsed.open_items,
    created_at: parsed.created_at,
    updated_at: parsed.updated_at,
  };
  if (parsed.role != null) profile.role = parsed.role;
  return profile;
}

export function mapCommitmentRow(row: unknown): Commitment {
  const parsed = parseRow(commitmentRowSchema, row, "commitments");
  const commitment: Commitment = {
    id: parsed.id,
    user_id: parsed.user_id,
    title: parsed.title,
    direction: parsed.direction,
    due_at: parsed.due_at ?? null,
    status: parsed.status,
    source_context: parsed.source_context,
    snoozed_until: parsed.snoozed_until ?? null,
    created_at: parsed.created_at,
    updated_at: parsed.updated_at,
  };
  if (parsed.person_ref != null) commitment.person_ref = parsed.person_ref;
  return commitment;
}

export function mapPreferenceRow(row: unknown): Preference {
  const parsed = parseRow(preferenceRowSchema, row, "preferences");
  return {
    user_id: parsed.user_id,
    key: parsed.key,
    value: parsed.value,
    updated_at: parsed.updated_at,
  };
}

export function mapApprovalRow(row: unknown): ActionApproval {
  const parsed = parseRow(approvalRowSchema, row, "action_approvals");
  const approval: ActionApproval = {
    approval_id: parsed.approval_id,
    user_id: parsed.user_id,
    action_type: parsed.action_type,
    preview_summary: parsed.preview_summary,
    expires_at: parsed.expires_at,
    status: parsed.status,
    created_at: parsed.created_at,
    resolved_at: parsed.resolved_at ?? null,
  };
  if (parsed.action_payload != null) approval.action_payload = parsed.action_payload;
  return approval;
}
