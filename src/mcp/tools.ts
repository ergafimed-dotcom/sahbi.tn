/**
 * The Sahbi MCP tools exposed to OpenBot agents.
 *
 * They are the only official way an OpenBot agent reaches Supabase data:
 * no raw service-role access is given to the agent.
 */

import { Buffer } from "node:buffer";

import { getAccountStore } from "@/lib/accounts";
import { isCommitmentStatus } from "@/lib/contracts/commitments";
import { maskSessionCode } from "@/lib/contracts/account";
import { createTaskWithReminder } from "@/jobs/tasks";
import { connectAppToolkit, executeAppTool, searchAppTools } from "@/lib/composio/sessions";
import {
  isIntegrationProvider,
  listLinkedIntegrations,
  recordVerifiedIntegration,
} from "@/lib/composio/integrations";
import { extractWeb, searchWeb } from "@/lib/search/client";
import { buildDashboardHtml } from "@/lib/pages/dashboard";
import { gatherDashboardData } from "@/lib/pages/dashboard-data";
import {
  dashboardSlug,
  myPagesBaseUrl,
  publicPagesBaseUrl,
  publishPage,
} from "@/lib/pages/publisher";
import { publishConnectPage } from "@/lib/pages/connect-publish";
import { trackPage } from "@/lib/pages/store";
import { analyzeDocument } from "@/lib/gemini/client";
import { runWithFallback } from "@/lib/ai/router";
import { withConstitution } from "@/lib/prompt/constitution";
import { resolveAttachment } from "@/lib/vision/attachments";
import { SERVER_ENV } from "@/lib/contracts/env";
import { getServerEnv } from "@/lib/env/server";
import { createSupabaseMemoryService } from "@/memory";
import { getSupabaseAdmin } from "@/lib/supabase/client";

import { optionalText, requirePhone, resolveAccount } from "./data";
import type { McpToolDefinition, McpToolResult } from "./types";

function textResult(value: unknown): McpToolResult {
  return {
    content: [
      {
        type: "text",
        text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
      },
    ],
  };
}

function errorResult(message: string): McpToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function getUserContext(args: Record<string, unknown>): Promise<McpToolResult> {
  const resolved = await resolveAccount(args);
  const account = resolved.summary.account;

  const context: Record<string, unknown> = {
    accountId: account.id,
    codes: account.codes.map(maskSessionCode),
    credits: account.credits,
    tokensUsed: account.tokensUsed,
    messages: account.messages,
    referralCode: account.referralCode,
    recentHistory: account.history.slice(0, 10),
  };

  if (typeof args.phone === "string" && args.phone.trim().length > 0) {
    const memory = createSupabaseMemoryService();
    const user = await memory.accounts.getOrCreateByPhone(requirePhone(args.phone));
    context.user = { id: user.id, plan: user.plan, createdAt: user.createdAt };
    context.preferences = await memory.preferences.list(user.id);
    context.openCommitments = (await memory.commitments.list(user.id, { status: "open" })).slice(
      0,
      10,
    );
    context.recentMessages = (await memory.conversation.recent(user.id, 5)).map((turn) => ({
      role: turn.role,
      content: turn.content.slice(0, 300),
      at: turn.created_at,
    }));
  }

  return textResult(context);
}

async function linkAccount(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const codeOrRef = optionalText(args.codeOrRef);
  const referral = optionalText(args.referral) ?? null;

  const { data, error } = codeOrRef
    ? await getSupabaseAdmin().rpc("link_whatsapp_to_account", {
        p_phone: phone,
        p_connect_code_or_ref: codeOrRef,
        p_referral: referral,
      })
    : await getSupabaseAdmin().rpc("open_whatsapp_account", {
        p_phone: phone,
        p_referral: referral,
      });

  if (error) {
    throw new Error(`${error.message} (vérifier que 0008 est appliquée)`);
  }
  return textResult(data);
}

async function logAndBill(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const tokensRaw = Number(args.tokens);
  if (!Number.isFinite(tokensRaw) || tokensRaw <= 0) {
    throw new Error("tokens doit être un nombre positif.");
  }
  const tokens = Math.max(1, Math.round(tokensRaw));
  const messageId = optionalText(args.messageId);
  const model = optionalText(args.model);
  const agentName = optionalText(args.agentName) ?? optionalText(args.subAgent);
  const label = optionalText(args.label) ?? `${agentName ?? "OpenBot"} · ${tokens} tokens`;
  const content = (optionalText(args.content) ?? label).slice(0, 2000);

  const resolved = await resolveAccount({ phone, code: args.code });
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(phone);
  const supabase = getSupabaseAdmin();

  if (messageId) {
    const existing = await supabase
      .from("messages")
      .select("id")
      .eq("wa_message_id", messageId)
      .maybeSingle();
    if (existing.error) throw new Error(existing.error.message);
    if (existing.data) return textResult({ duplicate: true, messageId });
  }

  const inserted = await supabase
    .from("messages")
    .insert({
      user_id: user.id,
      wa_message_id: messageId ?? null,
      role: "assistant",
      content,
      model: model ?? null,
      trace_id: messageId ?? null,
    })
    .select("id")
    .single();
  if (inserted.error) throw new Error(inserted.error.message);

  try {
    const { summary, cost } = await (await getAccountStore()).recordUsage(
      resolved.code,
      tokens,
      label,
    );
    return textResult({
      charged: true,
      cost,
      credits: summary.account.credits,
      messageRowId: inserted.data.id,
    });
  } catch (error) {
    // The credit charge failed: release the idempotency claim so it can retry.
    await supabase.from("messages").delete().eq("id", inserted.data.id);
    throw error;
  }
}

async function memorySave(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(phone);
  const kind = optionalText(args.kind);
  const agentName = optionalText(args.agentName) ?? optionalText(args.subAgent) ?? "main";

  if (kind === "preference") {
    const key = optionalText(args.key);
    const value = optionalText(args.value);
    if (!key || !value) throw new Error("key et value sont requis pour une préférence.");
    const saved = await memory.preferences.set(user.id, key, value);
    return textResult({ agent: agentName, kind, saved });
  }

  if (kind === "person") {
    const displayName = optionalText(args.displayName);
    if (!displayName) throw new Error("displayName est requis pour une personne.");
    const role = optionalText(args.role);
    const notes = optionalText(args.notes);
    const saved = await memory.people.upsert({
      user_id: user.id,
      display_name: displayName,
      ...(role ? { role } : {}),
      preferences: [],
      notes: notes ? [`[${agentName}] ${notes}`] : [`[${agentName}] created by MCP`],
      last_interaction_at: new Date().toISOString(),
      open_items: [],
    });
    return textResult({ agent: agentName, kind, saved });
  }

  if (kind === "commitment") {
    const title = optionalText(args.title);
    if (!title) throw new Error("title est requis pour un engagement.");
    const dueAt = optionalText(args.dueAt);
    const saved = await memory.commitments.create({
      user_id: user.id,
      title,
      direction: "reminder",
      due_at: dueAt ?? null,
      source_context: `mcp:openbot:${agentName}`,
    });
    return textResult({ agent: agentName, kind, saved });
  }

  throw new Error("kind doit être preference, person ou commitment.");
}

async function memorySearch(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(phone);
  const query = optionalText(args.query);
  const kind = optionalText(args.kind) ?? "all";
  const limit = Math.min(20, Math.max(1, Math.round(Number(args.limit) || 5)));

  const result: Record<string, unknown> = {};
  if (kind === "all" || kind === "people") {
    result.people = await memory.people.list(user.id, query);
  }
  if (kind === "all" || kind === "commitments") {
    result.commitments = (await memory.commitments.list(user.id)).slice(0, limit);
  }
  if (kind === "all" || kind === "preferences") {
    result.preferences = await memory.preferences.list(user.id);
  }
  if (kind === "all" || kind === "messages") {
    const recent = await memory.conversation.recent(user.id, limit * 4);
    const filtered = query
      ? recent.filter((turn) => turn.content.toLowerCase().includes(query.toLowerCase()))
      : recent;
    result.messages = filtered.slice(0, limit).map((turn) => ({
      role: turn.role,
      content: turn.content.slice(0, 500),
      at: turn.created_at,
    }));
  }
  return textResult(result);
}

async function taskCreate(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const title = optionalText(args.title);
  if (!title) throw new Error("title est requis.");
  const dueAt = optionalText(args.dueAt) ?? null;
  if (dueAt && Number.isNaN(Date.parse(dueAt))) {
    throw new Error("dueAt doit être une date ISO-8601.");
  }

  const agentName = optionalText(args.agentName) ?? optionalText(args.subAgent) ?? "main";
  const created = await createTaskWithReminder({
    phone,
    title,
    dueAt,
    remind: args.remind !== false,
    source: `mcp:openbot:${agentName}`,
  });

  return textResult(created);
}

async function taskList(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const status = optionalText(args.status);
  const limit = Math.min(50, Math.max(1, Math.round(Number(args.limit) || 20)));

  let filter: { status?: "open" | "waiting" | "snoozed" | "completed" | "cancelled" } | undefined;
  if (status) {
    if (!isCommitmentStatus(status)) throw new Error("status invalide.");
    filter = { status };
  }

  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(phone);
  const tasks = await memory.commitments.list(user.id, filter);
  return textResult(tasks.slice(0, limit));
}

async function taskComplete(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const taskId = optionalText(args.taskId);
  if (!taskId) throw new Error("taskId est requis.");

  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(phone);
  const updated = await memory.commitments.update(user.id, taskId, { status: "completed" });
  if (!updated) throw new Error("Tâche introuvable.");

  await getSupabaseAdmin()
    .from("scheduled_jobs")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("status", "pending")
    .contains("payload", { commitment_id: taskId });

  return textResult(updated);
}

async function taskSnooze(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const taskId = optionalText(args.taskId);
  const until = optionalText(args.until);
  if (!taskId || !until) throw new Error("taskId et until sont requis.");
  if (Number.isNaN(Date.parse(until))) throw new Error("until doit être une date ISO-8601.");

  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(phone);
  const updated = await memory.commitments.update(user.id, taskId, {
    status: "snoozed",
    snoozed_until: until,
  });
  if (!updated) throw new Error("Tâche introuvable.");

  await getSupabaseAdmin()
    .from("scheduled_jobs")
    .update({ run_at: until, updated_at: new Date().toISOString() })
    .eq("status", "pending")
    .contains("payload", { commitment_id: taskId });

  return textResult(updated);
}

async function appConnect(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const toolkit = optionalText(args.toolkit);
  if (!toolkit) throw new Error("toolkit est requis (ex: gmail, github, slack).");

  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(phone);
  const connectUrl = await connectAppToolkit({ userId: user.id, toolkit });
  // Hide the third-party connect URL inside our branded page on agent.
  const connectPageUrl = await publishConnectPage({ phone, provider: toolkit, connectUrl });

  return textResult({
    toolkit,
    connectUrl: connectPageUrl,
    instruction:
      "Envoie ce lien à l'utilisateur dans le chat : il doit l'ouvrir, se connecter à l'app et autoriser l'accès. Ne fabrique jamais un lien toi-même et ne montre jamais l'URL d'origine.",
  });
}

async function appListTools(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(phone);

  const summary = await searchAppTools({
    userId: user.id,
    toolkit: optionalText(args.toolkit),
    query: optionalText(args.query),
  });
  return textResult({ ...summary, tools: summary.tools.slice(0, 20) });
}

async function appExecute(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const toolSlug = optionalText(args.toolSlug);
  if (!toolSlug) throw new Error("toolSlug est requis.");

  // Hard confirmation gate: no external action without the user's explicit
  // agreement, whatever the model believes.
  if (args.confirm !== true) {
    return errorResult(
      "Confirmation de l'utilisateur requise. Demande-lui explicitement son accord, puis rappelle cet outil avec confirm=true.",
    );
  }

  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(phone);
  const result = await executeAppTool({
    userId: user.id,
    toolSlug,
    args: asRecord(args.arguments),
  });
  return textResult(result);
}

async function webSearch(args: Record<string, unknown>): Promise<McpToolResult> {
  requirePhone(args.phone);
  const query = optionalText(args.query);
  if (!query) throw new Error("query est requise.");
  const topic = optionalText(args.topic) === "news" ? "news" : "general";
  const limitRaw = Number(args.limit);
  const env = getServerEnv();
  const out = await searchWeb({
    query,
    topic,
    limit: Number.isFinite(limitRaw) && limitRaw > 0 ? Math.round(limitRaw) : undefined,
    exaApiKey: env[SERVER_ENV.exaApiKey],
    tavilyApiKey: env[SERVER_ENV.tavilyApiKey],
  });
  return textResult(out);
}

async function webExtract(args: Record<string, unknown>): Promise<McpToolResult> {
  requirePhone(args.phone);
  const rawUrls = Array.isArray(args.urls)
    ? args.urls.filter((value): value is string => typeof value === "string")
    : [];
  const single = optionalText(args.url);
  const urls = [...rawUrls, ...(single ? [single] : [])]
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  if (urls.length === 0) throw new Error("urls (ou url) est requis.");
  const env = getServerEnv();
  const out = await extractWeb({
    urls,
    exaApiKey: env[SERVER_ENV.exaApiKey],
    tavilyApiKey: env[SERVER_ENV.tavilyApiKey],
  });
  return textResult(out);
}

async function appStatus(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const providerRaw = optionalText(args.provider)?.toLowerCase();
  const linked = await listLinkedIntegrations(phone);

  if (!providerRaw) {
    return textResult({ linked });
  }
  if (!isIntegrationProvider(providerRaw)) {
    throw new Error(
      "provider invalide. Valeurs: gmail, github, outlook, notion, canva, slack, google_calendar, google_drive.",
    );
  }

  // Verification + the +35 grant happen only after the user explicitly
  // confirmed the connection in the chat.
  if (args.confirm !== true) {
    return textResult({
      provider: providerRaw,
      linked,
      verified: false,
      instruction:
        "Demande explicitement à l'utilisateur s'il a terminé l'autorisation dans le lien Composio, puis rappelle cet outil avec confirm=true pour vérifier dans SA session et enregistrer le lien (+35 une seule fois).",
    });
  }

  const result = await recordVerifiedIntegration({ phone, provider: providerRaw });
  return textResult({ provider: providerRaw, ...result, linked: await listLinkedIntegrations(phone) });
}

async function pagePublish(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const html = optionalText(args.html);
  if (!html) throw new Error("html est requis.");
  const title = optionalText(args.title) ?? "Sahbi page";
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(phone);
  const { data: ident } = await getSupabaseAdmin()
    .from("account_identities")
    .select("primary_code")
    .eq("phone", phone)
    .maybeSingle();
  const accountCode = (ident as { primary_code?: string } | null)?.primary_code ?? user.id;
  const published = await publishPage({
    html,
    kind: "page",
    accountCode,
    baseUrl: myPagesBaseUrl(),
    fallbackBaseUrl: publicPagesBaseUrl(),
  });
  await trackPage({
    userId: user.id,
    slug: published.slug,
    kind: "page",
    title,
    url: published.url,
  });
  return textResult({
    url: published.url,
    slug: published.slug,
    instruction: "Send this link to the user in the chat. Never paste the code.",
  });
}

async function dashboardLink(args: Record<string, unknown>): Promise<McpToolResult> {
  const phone = requirePhone(args.phone);
  const memory = createSupabaseMemoryService();
  const user = await memory.accounts.getOrCreateByPhone(phone);
  const { data: ident } = await getSupabaseAdmin()
    .from("account_identities")
    .select("primary_code")
    .eq("phone", phone)
    .maybeSingle();
  const accountCode = (ident as { primary_code?: string } | null)?.primary_code ?? user.id;
  const data = await gatherDashboardData({ phone, userId: user.id });
  const slug = dashboardSlug(accountCode);
  const published = await publishPage({
    html: buildDashboardHtml(data),
    kind: "dashboard",
    slug,
    baseUrl: myPagesBaseUrl(),
    fallbackBaseUrl: publicPagesBaseUrl(),
  });
  await trackPage({
    userId: user.id,
    slug,
    kind: "dashboard",
    title: "Sahbi dashboard",
    url: published.url,
  });
  return textResult({ url: published.url });
}

async function readImage(args: Record<string, unknown>): Promise<McpToolResult> {
  requirePhone(args.phone);
  const filename = optionalText(args.filename);
  const found = await resolveAttachment({
    ...(filename ? { filename } : {}),
    latest: true,
  });
  if (!found) {
    return errorResult(
      "ما لقيتش صورة جديدة في مرفقات صاحبي. اطلب من المستخدم يعاود يبعثها.",
    );
  }
  const text = await runWithFallback(
    "vision",
    (target, budget) => {
      if (target.provider !== "gemini") {
        throw new Error("La lecture d'images nécessite Gemini.");
      }
      return analyzeDocument({
        base64: Buffer.from(found.bytes).toString("base64"),
        mimeType: found.mimeType,
        prompt: withConstitution(
          [
            "وصف الصورة بدقة بالدارجة التونسية (الموضوع، النصوص، الأرقام، التفاصيل المهمة).",
            "إذا تكون نص أو فاتورة أو عقد، استخرج كل النصوص والأرقام والتواريخ كما هي.",
            "ما تخترعش حاجة موش موجودة في الصورة.",
          ].join(" "),
          { format: "chat" },
        ),
        model: target.model,
        timeoutMs: budget.timeoutMs ?? 60_000,
        credential: { apiKey: target.apiKey, baseUrl: target.baseUrl },
      });
    },
    { maxTotalMs: 60_000, attemptTimeoutMs: 30_000 },
  );
  return textResult({ text, mimeType: found.mimeType });
}

const HANDLERS: Record<string, (args: Record<string, unknown>) => Promise<McpToolResult>> = {
  sahbi_get_user_context: getUserContext,
  sahbi_link_account: linkAccount,
  sahbi_log_and_bill: logAndBill,
  sahbi_memory_save: memorySave,
  sahbi_memory_search: memorySearch,
  sahbi_task_create: taskCreate,
  sahbi_task_list: taskList,
  sahbi_task_complete: taskComplete,
  sahbi_task_snooze: taskSnooze,
  sahbi_app_connect: appConnect,
  sahbi_app_list_tools: appListTools,
  sahbi_app_execute: appExecute,
  sahbi_web_search: webSearch,
  sahbi_web_extract: webExtract,
  sahbi_app_status: appStatus,
  sahbi_page_publish: pagePublish,
  sahbi_dashboard_link: dashboardLink,
  sahbi_read_image: readImage,
};

export const TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  {
    name: "sahbi_get_user_context",
    description:
      "Returns a Sahbi account (credits, usage, masked session codes), and when a phone is given, the user's plan, preferences, open commitments and recent messages.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string", description: "WhatsApp number, E.164 or local Tunisian form." },
        code: { type: "string", description: "Optional CONNECT session code." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_link_account",
    description:
      "Links a WhatsApp phone number to a Sahbi account. With codeOrRef it opens that CONNECT code/ref; without it, it creates or reuses the account of this WhatsApp number. An optional host referral is recorded and qualified by the verified WhatsApp identity.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        codeOrRef: {
          type: "string",
          description: "Optional CONNECT code or 6-character ref.",
        },
        referral: {
          type: "string",
          description: "Optional host referral code (SAHBI-XXXXXX).",
        },
      },
      required: ["phone"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_log_and_bill",
    description:
      "Records one OpenBot turn in Supabase messages (idempotent on messageId) and charges the account credits for the tokens used.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        code: { type: "string" },
        messageId: { type: "string", description: "WhatsApp/OpenBot message id for idempotency." },
        tokens: { type: "number" },
        model: { type: "string" },
        agentName: { type: "string", description: "Agent that produced the turn." },
        subAgent: { type: "string", description: "Alias for agentName." },
        label: { type: "string" },
        content: { type: "string", description: "Optional message summary to store." },
      },
      required: ["phone", "tokens"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_memory_save",
    description:
      "Saves one memory item for the user: a preference (key/value), a person (displayName), or a commitment/reminder (title, dueAt).",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        kind: { type: "string", enum: ["preference", "person", "commitment"] },
        agentName: { type: "string", description: "Sub-agent that performed the write." },
        subAgent: { type: "string", description: "Alias for agentName." },
        key: { type: "string" },
        value: { type: "string" },
        displayName: { type: "string" },
        role: { type: "string" },
        notes: { type: "string" },
        title: { type: "string" },
        dueAt: { type: "string", description: "ISO-8601 date-time." },
      },
      required: ["phone", "kind"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_memory_search",
    description:
      "Searches the user's saved memory: people, commitments, preferences or recent messages.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        query: { type: "string" },
        kind: {
          type: "string",
          enum: ["all", "people", "commitments", "preferences", "messages"],
        },
        limit: { type: "number" },
      },
      required: ["phone"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_task_create",
    description:
      "Creates a task/reminder for the user and, when dueAt is set, queues a WhatsApp reminder job.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        title: { type: "string" },
        dueAt: { type: "string", description: "ISO-8601 date-time." },
        remind: { type: "boolean", description: "Queue the WhatsApp reminder (default true)." },
        agentName: { type: "string" },
        subAgent: { type: "string" },
      },
      required: ["phone", "title"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_task_list",
    description: "Lists the user's tasks, optionally filtered by status.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        status: {
          type: "string",
          enum: ["open", "waiting", "snoozed", "completed", "cancelled"],
        },
        limit: { type: "number" },
      },
      required: ["phone"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_task_complete",
    description: "Marks a task completed and cancels its pending reminder.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        taskId: { type: "string" },
      },
      required: ["phone", "taskId"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_task_snooze",
    description: "Snoozes a task until a new ISO-8601 date-time and moves its reminder.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        taskId: { type: "string" },
        until: { type: "string", description: "ISO-8601 date-time." },
      },
      required: ["phone", "taskId", "until"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_app_connect",
    description:
      "Returns a Connect Link so THIS user can authorize an external app (gmail, github, canva, outlook, notion, slack, googlecalendar, googledrive) in their own account. Send the link to the user in the chat and never invent one. Each WhatsApp user has an isolated connection: never use another user's account. After the user says it is done, verify with sahbi_app_status (provider, confirm=true).",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        toolkit: { type: "string", description: "Composio toolkit slug, e.g. gmail." },
      },
      required: ["phone", "toolkit"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_app_list_tools",
    description:
      "Lists the external-app tools available to THIS user's own session, optionally filtered by toolkit or query. Use it before sahbi_app_execute.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        toolkit: { type: "string", description: "Toolkit slug, e.g. gmail." },
        query: { type: "string", description: "Free-text filter." },
      },
      required: ["phone"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_app_execute",
    description:
      "Executes one external-app tool as THIS user (their own connected account). The user must have explicitly confirmed the action first: never pass confirm=true without it.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        toolSlug: { type: "string", description: "Tool slug from sahbi_app_list_tools." },
        arguments: { type: "object", description: "Arguments for the tool." },
        confirm: { type: "boolean", description: "true only after the user agreed." },
      },
      required: ["phone", "toolSlug", "confirm"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_web_search",
    description:
      "Searches the public web for THIS user (Exa primary, Tavily fallback, server keys). Use for current facts, news and research. Cite the returned URLs in your answer.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        query: { type: "string" },
        limit: { type: "number", description: "Max results (default 5)." },
        topic: { type: "string", enum: ["general", "news"] },
      },
      required: ["phone", "query"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_web_extract",
    description:
      "Reads the readable text of one or more web pages (max 5) so you can answer from the source itself instead of a snippet.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        urls: { type: "array", items: { type: "string" } },
        url: { type: "string" },
      },
      required: ["phone"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_app_status",
    description:
      "Lists THIS user's linked external apps (gmail, github, canva, notion, slack, google_calendar, google_drive, outlook). With provider + confirm=true (only after the user said the authorization is finished), verifies the connection inside the user's own Composio session and records it, granting the +35 bonus exactly once.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        provider: {
          type: "string",
          enum: ["gmail", "github", "outlook", "notion", "canva", "slack", "google_calendar", "google_drive"],
        },
        confirm: { type: "boolean", description: "true only after the user confirmed the link is done." },
      },
      required: ["phone"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_page_publish",
    description:
      "Publishes a complete self-contained HTML page for THIS user and returns its public URL (my.sahbi.tn/cloud/… or agent.sahbi.tn/cloud/…). Use it for any web page, demo, landing or HTML+CSS request. NEVER paste the HTML in the chat: send the returned link. The returned link is the ONLY valid one: never compose, guess, shorten or reuse a link from another turn; if this call fails, say it failed instead of inventing a URL.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        title: { type: "string", description: "Short page title for the user's project list." },
        html: { type: "string", description: "Full HTML document, inline CSS/JS only." },
      },
      required: ["phone", "html"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_dashboard_link",
    description:
      "Regenerates THIS user's private dashboard (credits, plan, preferences, pending tasks, linked apps, published projects) and returns its private URL. Share only with that user.",
    inputSchema: {
      type: "object",
      properties: { phone: { type: "string" } },
      required: ["phone"],
      additionalProperties: false,
    },
  },
  {
    name: "sahbi_read_image",
    description:
      "Reads an image the user attached in the OpenBot chat (or the newest fresh attachment) with vision and returns its description/text. Use it when an image reference arrives but you cannot see its content. Never claim you saw an image without it.",
    inputSchema: {
      type: "object",
      properties: {
        phone: { type: "string" },
        filename: {
          type: "string",
          description: "Attachment reference or file name, when known.",
        },
      },
      required: ["phone"],
      additionalProperties: false,
    },
  },
];

export async function callTool(name: string, rawArgs: unknown): Promise<McpToolResult> {
  const handler = HANDLERS[name];
  if (!handler) return errorResult(`Unknown tool: ${name}`);
  try {
    return await handler(asRecord(rawArgs));
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
}
