/**
 * Extracts the approved external-app action from an `action_approvals` row.
 *
 * The brain stores the model arguments in different shapes depending on the
 * version that parked the approval:
 *   { tool, toolSlug, arguments }                 (normalised)
 *   { tool, arguments: { toolSlug, arguments } }  (raw model args)
 *   { tool, arguments: { arguments: { ... } } }   (legacy double wrapper)
 * All of them must resolve to one concrete tool slug + arguments object,
 * otherwise a user's «أكد» resolves an approval that never executes.
 */

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export interface ComposioApprovalAction {
  toolSlug: string;
  args: Record<string, unknown>;
}

function findAction(value: unknown, depth: number): ComposioApprovalAction | null {
  if (depth > 4) return null;
  const record = asRecord(value);
  if (!record) return null;
  const slug = typeof record.toolSlug === "string" ? record.toolSlug.trim() : "";
  if (slug.length > 0) {
    return { toolSlug: slug, args: asRecord(record.arguments) ?? {} };
  }
  return findAction(record.arguments, depth + 1);
}

export function extractComposioApproval(payload: unknown): ComposioApprovalAction | null {
  const record = asRecord(payload);
  if (!record) return null;
  if (typeof record.tool === "string" && record.tool !== "sahbi_app_execute") return null;
  return findAction(record, 0);
}
