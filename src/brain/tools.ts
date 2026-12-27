/**
 * The brain's internal tool registry.
 *
 * These are the SAME deterministic handlers the MCP server exposes, called
 * in-process (no HTTP round-trip, no OpenBot agent in the middle). Two rules
 * make this safe:
 *
 * 1. Identity is never a model argument: `phone` is injected server-side and
 *    every handler scopes its query by the user resolved from that phone.
 * 2. Sensitive external actions are NOT executed here. They create an
 *    `action_approvals` row and the model must ask the user to confirm; the
 *    approved action is executed later by the deterministic confirm flow.
 */

import type { GeminiFunctionDeclaration } from "@/lib/contracts/gemini";
import { recordAction, ACTION_KINDS } from "@/lib/actions/ledger";
import { extractComposioApproval } from "@/lib/composio/approval";
import { requiresAppConfirmation, summarizeAppResult } from "@/lib/composio/result";
import { TOOL_DEFINITIONS, callTool } from "@/mcp/tools";
import { createSupabaseApprovalService } from "@/memory";

/** Tools the WhatsApp brain may call. Everything else stays MCP-only. */
const BRAIN_TOOLS = [
  "sahbi_get_user_context",
  "sahbi_memory_save",
  "sahbi_memory_search",
  "sahbi_task_create",
  "sahbi_task_list",
  "sahbi_task_complete",
  "sahbi_task_snooze",
  "sahbi_recurring_list",
  "sahbi_recurring_cancel",
  "sahbi_app_connect",
  "sahbi_app_list_tools",
  "sahbi_app_execute",
  "sahbi_web_search",
  "sahbi_web_extract",
  "sahbi_app_status",
  "sahbi_page_publish",
  "sahbi_dashboard_link",
  "sahbi_page_list",
  "sahbi_page_delete",
] as const;

type BrainToolName = (typeof BRAIN_TOOLS)[number];

/** Actions that leave the machine or touch a third party: explicit yes first. */
const CONFIRM_REQUIRED = new Set<BrainToolName>(["sahbi_app_execute"]);

/**
 * Read-only app tools (get/list/search/fetch) run immediately without an
 * approval row and their payload is summarised for the model: the raw JSON
 * never reaches WhatsApp. Writes still go through the confirmation gate.
 */
async function executeReadOnlyAppAction(input: {
  phone: string;
  action: { toolSlug: string; args: Record<string, unknown> };
}): Promise<BrainToolOutcome> {
  try {
    const result = await callTool("sahbi_app_execute", {
      phone: input.phone,
      toolSlug: input.action.toolSlug,
      arguments: input.action.args,
      confirm: true,
    });
    const raw = result.content.map((part) => part.text).join("\n").trim();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      // plain error text from the tool handler
    }
    if (parsed === null) {
      const plain = raw.replace(/[{}]/g, " ").replace(/\s+/g, " ").trim().slice(0, 280);
      return { text: plain || "ما رجعتش الأداة نتيجة.", isError: Boolean(result.isError) };
    }
    const summary = summarizeAppResult(input.action.toolSlug, parsed);
    return {
      text: summary.text,
      isError: Boolean(result.isError) || !summary.ok,
    };
  } catch (error) {
    return {
      text: error instanceof Error ? error.message : String(error),
      isError: true,
    };
  }
}

/**
 * Only real side effects belong in the ledger. Reads (context, task list,
 * memory search, app status) would flood it with noise and, worse, with
 * "failed" rows the next turn could mistake for real failed actions.
 */
const LOGGED_TOOLS = new Set<BrainToolName>([
  "sahbi_memory_save",
  "sahbi_task_create",
  "sahbi_task_complete",
  "sahbi_task_snooze",
  "sahbi_recurring_cancel",
  "sahbi_page_publish",
  "sahbi_dashboard_link",
  "sahbi_page_delete",
  "sahbi_app_connect",
  "sahbi_app_execute",
]);

const APPROVAL_TTL_MS = 10 * 60 * 1000;

function isBrainTool(name: string): name is BrainToolName {
  return (BRAIN_TOOLS as readonly string[]).includes(name);
}

/**
 * Gemini's function schemas are an OpenAPI subset: `additionalProperties`
 * and a few JSON-Schema keywords are rejected with HTTP 400, so they are
 * stripped recursively instead of being sent.
 */
function sanitizeSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeSchema);
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key === "additionalProperties") continue;
    if (key === "required" && Array.isArray(child) && child.length === 0) continue;
    out[key] = sanitizeSchema(child);
  }
  return out;
}

/**
 * Gemini declarations for the brain tools. The `phone` property is stripped
 * from every schema: the model simply cannot choose an identity.
 */
export function brainToolDeclarations(): GeminiFunctionDeclaration[] {
  return TOOL_DEFINITIONS.filter((tool) => isBrainTool(tool.name)).map((tool) => {
    const properties: Record<string, unknown> = { ...tool.inputSchema.properties };
    delete properties.phone;
    return {
      name: tool.name,
      description: tool.description,
      parameters: sanitizeSchema({
        type: "object",
        properties,
        required: (tool.inputSchema.required ?? []).filter((key) => key !== "phone"),
        additionalProperties: false,
      }) as Record<string, unknown>,
    };
  });
}

export interface BrainToolOutcome {
  /** Text handed back to the model as the functionResponse. */
  text: string;
  isError: boolean;
  /** True when the action is parked for explicit user confirmation. */
  pendingApproval?: { approvalId: string; summary: string };
}

/** Short human summary per tool, written into the action ledger. */
function summarize(name: BrainToolName, args: Record<string, unknown>): string {
  switch (name) {
    case "sahbi_task_create":
      return `${args.recurrence ? "أنشأت تذكير متكرر" : "أنشأت تذكير"}: ${String(args.title ?? "").slice(0, 120)}`;
    case "sahbi_task_complete":
      return `كمّلت مهمة: ${String(args.taskId ?? "").slice(0, 60)}`;
    case "sahbi_task_snooze":
      return `أجّلت مهمة إلى ${String(args.until ?? "").slice(0, 40)}`;
    case "sahbi_recurring_cancel":
      return args.all === true
        ? "لغيت كل التذكيرات المتكررة"
        : `لغيت تذكير متكرر: ${String(args.query ?? args.recurrenceId ?? "").slice(0, 80)}`;
    case "sahbi_page_publish":
      return `نشرت صفحة: ${String(args.title ?? "Sahbi page").slice(0, 80)}`;
    case "sahbi_dashboard_link":
      return "جدّدت رابط لوحتك الخاصة";
    case "sahbi_page_delete":
      return args.all === true
        ? "حذفت كل صفحاتك المنشورة"
        : `حذفت صفحة: ${String(args.slug ?? "").slice(0, 60)}`;
    case "sahbi_app_connect":
      return `ولّدت رابط ربط ${String(args.toolkit ?? "تطبيق")}`;
    case "sahbi_app_execute":
      return `نفّذت أداة خارجية: ${String(args.toolSlug ?? "").slice(0, 80)}`;
    case "sahbi_web_search":
      return `بحثت في الويب: ${String(args.query ?? "").slice(0, 80)}`;
    case "sahbi_web_extract":
      return "قريت صفحة من الويب";
    case "sahbi_memory_save":
      return `حفظت معلومة (${String(args.kind ?? "memory")})`;
    default:
      return `استعملت الأداة ${name}`;
  }
}

function actionKind(name: BrainToolName): string {
  if (
    name === "sahbi_task_create" ||
    name === "sahbi_task_complete" ||
    name === "sahbi_task_snooze" ||
    name === "sahbi_recurring_cancel"
  ) {
    return ACTION_KINDS.task;
  }
  if (name === "sahbi_page_publish") return ACTION_KINDS.page;
  if (name === "sahbi_page_delete") return ACTION_KINDS.page;
  if (name === "sahbi_dashboard_link") return ACTION_KINDS.dashboard;
  if (name === "sahbi_app_connect") return ACTION_KINDS.appConnect;
  if (name === "sahbi_app_execute") return ACTION_KINDS.appExecute;
  if (name === "sahbi_web_search" || name === "sahbi_web_extract") return ACTION_KINDS.search;
  return ACTION_KINDS.memory;
}

/**
 * Runs one model-requested tool with the server-side identity.
 * Never throws: a failure comes back as text the model can recover from.
 */
export async function executeBrainTool(input: {
  name: string;
  args: Record<string, unknown>;
  phone: string;
  userId: string;
  traceId?: string;
  /** Channel this turn came from; carried into scheduled reminders. */
  channel?: "whatsapp" | "site" | "telegram";
}): Promise<BrainToolOutcome> {
  if (!isBrainTool(input.name)) {
    return { text: `Unknown tool: ${input.name}`, isError: true };
  }
  const name = input.name;

  // Sensitive action: park it, tell the model to ask for a real confirmation.
  if (CONFIRM_REQUIRED.has(name)) {
    try {
      const approvals = createSupabaseApprovalService();
      let summary = `بانتظار تأكيدك: ${String(input.args.toolSlug ?? name).slice(0, 100)}`;
      let actionPayload: Record<string, unknown> = {
        tool: name,
        arguments: input.args,
        phone: input.phone,
      };
      if (name === "sahbi_app_execute") {
        // Normalise once, here: the confirmation flow then always finds a
        // concrete toolSlug + arguments, whatever wrapper the model used.
        const action = extractComposioApproval(input.args);
        if (!action) {
          return {
            text: "toolSlug est requis pour préparer l'action externe.",
            isError: true,
          };
        }
        // A pure read changes nothing at the provider: no approval needed.
        if (!requiresAppConfirmation(action.toolSlug)) {
          return executeReadOnlyAppAction({ phone: input.phone, action });
        }
        summary = `بانتظار تأكيدك: ${action.toolSlug.slice(0, 100)}`;
        actionPayload = {
          tool: name,
          toolSlug: action.toolSlug,
          arguments: action.args,
          phone: input.phone,
        };
      }
      const approval = await approvals.request({
        user_id: input.userId,
        action_type: "external_api",
        preview_summary: summary,
        expires_at: new Date(Date.now() + APPROVAL_TTL_MS).toISOString(),
        action_payload: actionPayload,
      });
      await recordAction({
        userId: input.userId,
        kind: actionKind(name),
        status: "pending",
        summary,
        tool: name,
        payload: input.args,
        approvalId: approval.approval_id,
        traceId: input.traceId ?? null,
      });
      return {
        text:
          "Action en attente de confirmation. N'exécute rien et ne prétends rien avoir fait: " +
          `demande à l'utilisateur de confirmer explicitement (${summary}).`,
        isError: false,
        pendingApproval: { approvalId: approval.approval_id, summary },
      };
    } catch (error) {
      return {
        text: `Impossible de préparer la confirmation: ${
          error instanceof Error ? error.message : String(error)
        }`,
        isError: true,
      };
    }
  }

  try {
    const toolArgs: Record<string, unknown> = { ...input.args, phone: input.phone };
    if (input.channel) {
      // Server-side provenance: never let the model choose the reminder channel.
      toolArgs.channel = input.channel === "telegram" ? "telegram" : "whatsapp";
      toolArgs.source = `${input.channel}:brain`;
    }
    const result = await callTool(name, toolArgs);
    const text = result.content.map((part) => part.text).join("\n");
    const isError = Boolean(result.isError);
    if (LOGGED_TOOLS.has(name)) {
      await recordAction({
        userId: input.userId,
        kind: actionKind(name),
        status: isError ? "failed" : "completed",
        summary: summarize(name, input.args),
        tool: name,
        payload: input.args,
        result: isError ? null : text.slice(0, 4000),
        error: isError ? text.slice(0, 500) : null,
        traceId: input.traceId ?? null,
      });
    }
    return { text: text || "OK", isError };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (LOGGED_TOOLS.has(name)) {
      await recordAction({
        userId: input.userId,
        kind: actionKind(name),
        status: "failed",
        summary: summarize(name, input.args),
        tool: name,
        payload: input.args,
        error: message.slice(0, 500),
        traceId: input.traceId ?? null,
      });
    }
    return { text: message, isError: true };
  }
}
