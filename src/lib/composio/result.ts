/**
 * Reading and humanising a COMPOSIO_MULTI_EXECUTE_TOOL result.
 *
 * Two problems are solved here:
 *  1. The payload has `error: null` on success, so a naive string match on
 *     `"error"` reports a false failure: inspect the real fields instead.
 *  2. The raw JSON must never reach WhatsApp or burn the model's context:
 *     `summarizeAppResult` turns it into a short Arabic summary (titles,
 *     senders, dates, useful links) with no JSON syntax.
 */

/** Slug prefixes mapped to the app name a user recognises. */
const APP_NAMES: ReadonlyArray<readonly [string, string]> = [
  ["GMAIL", "Gmail"],
  ["GOOGLEMAIL", "Gmail"],
  ["OUTLOOK", "Outlook"],
  ["GITHUB", "GitHub"],
  ["NOTION", "Notion"],
  ["CANVA", "Canva"],
  ["SLACK", "Slack"],
  ["GOOGLECALENDAR", "Google Calendar"],
  ["GOOGLE_CALENDAR", "Google Calendar"],
  ["GOOGLEDRIVE", "Google Drive"],
  ["GOOGLE_DRIVE", "Google Drive"],
  ["GOOGLESHEETS", "Google Sheets"],
  ["GOOGLEDOCS", "Google Docs"],
  ["GOOGLETASKS", "Google Tasks"],
  ["GOOGLEPHOTOS", "Google Photos"],
  ["GOOGLEMAPS", "Google Maps"],
  ["GOOGLEMEET", "Google Meet"],
  ["GOOGLE_MAPS", "Google Maps"],
  ["DISCORD", "Discord"],
  ["FIGMA", "Figma"],
  ["TRELLO", "Trello"],
  ["DROPBOX", "Dropbox"],
  ["ONEDRIVE", "OneDrive"],
  ["ONE_DRIVE", "OneDrive"],
  ["MICROSOFT_TEAMS", "Microsoft Teams"],
  ["JIRA", "Jira"],
  ["LINEAR", "Linear"],
  ["ASANA", "Asana"],
  ["CLICKUP", "ClickUp"],
  ["AIRTABLE", "Airtable"],
  ["HUBSPOT", "HubSpot"],
  ["CALENDLY", "Calendly"],
  ["ZOOM", "Zoom"],
  ["YOUTUBE", "YouTube"],
  ["TWITTER", "X (Twitter)"],
  ["LINKEDIN", "LinkedIn"],
  ["SHOPIFY", "Shopify"],
  ["STRIPE", "Stripe"],
  ["DOCUSIGN", "DocuSign"],
  ["MAILCHIMP", "Mailchimp"],
  ["BREVO", "Brevo"],
  ["TELEGRAM", "Telegram"],
];

/** Verbs that only read data: they never change anything at the provider. */
const READ_VERBS = new Set([
  "GET",
  "LIST",
  "SEARCH",
  "FETCH",
  "FIND",
  "READ",
  "RETRIEVE",
  "QUERY",
  "DOWNLOAD",
  "COUNT",
  "DESCRIBE",
  "SHOW",
  "VIEW",
  "CHECK",
  "VALIDATE",
  "LOOKUP",
  "RESOLVE",
  "BROWSE",
  "INSPECT",
  "STATUS",
  "INFO",
  "DETAILS",
  "PREVIEW",
  "SCAN",
  "DISCOVER",
  "FILTER",
  "SUGGEST",
  "AUTOCOMPLETE",
  "RECALL",
  "HISTORY",
]);

/** Verbs that write, send, delete or otherwise change state. */
const WRITE_VERBS = new Set([
  "SEND",
  "CREATE",
  "UPDATE",
  "DELETE",
  "REMOVE",
  "POST",
  "PUT",
  "PATCH",
  "INSERT",
  "ADD",
  "EDIT",
  "WRITE",
  "UPLOAD",
  "PUBLISH",
  "SHARE",
  "COMMENT",
  "REPLY",
  "FORWARD",
  "ARCHIVE",
  "TRASH",
  "MOVE",
  "RENAME",
  "SCHEDULE",
  "CANCEL",
  "COMPLETE",
  "START",
  "STOP",
  "REOPEN",
  "SET",
  "ENABLE",
  "DISABLE",
  "INVITE",
  "ASSIGN",
  "LABEL",
  "MARK",
  "UNSUBSCRIBE",
  "CLEAR",
  "DESTROY",
  "DUPLICATE",
  "COPY",
  "SAVE",
  "SUBMIT",
  "APPROVE",
  "REJECT",
  "CLONE",
  "MERGE",
  "COMMIT",
  "PUSH",
  "MODIFY",
  "REACT",
  "PIN",
  "UNPIN",
  "FOLLOW",
  "UNFOLLOW",
  "BLOCK",
  "UNBLOCK",
  "JOIN",
  "LEAVE",
  "KICK",
  "BAN",
  "CLOSE",
  "LOCK",
  "UNLOCK",
  "TRIGGER",
  "RUN",
  "EXECUTE",
  "IMPORT",
  "SYNC",
  "REFRESH",
  "REVOKE",
  "GRANT",
  "TRANSFER",
  "PAY",
  "CHARGE",
  "REFUND",
  "SUBSCRIBE",
  "REGISTER",
  "VERIFY",
  "CONFIRM",
  "ACCEPT",
  "DECLINE",
  "VOTE",
  "END",
  "PAUSE",
  "RESUME",
  "RESCHEDULE",
  "RESTORE",
  "PURGE",
  "WIPE",
  "RESET",
  "CHANGE",
  "TOGGLE",
  "ATTACH",
  "DETACH",
  "LOG",
  "NOTIFY",
  "ALERT",
  "REMIND",
  "DRAFT",
  "GENERATE",
  "MAKE",
  "APPEND",
  "RESEND",
  "REREQUEST",
  "RERUN",
]);

/**
 * True only for a tool whose action verb is a pure read. Unknown verbs stay
 * write-by-default so a surprising tool can never run unconfirmed.
 */
export function isReadOnlyAppTool(toolSlug: string): boolean {
  const tokens = toolSlug
    .trim()
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
  for (const token of tokens) {
    if (READ_VERBS.has(token)) return true;
    if (WRITE_VERBS.has(token)) return false;
  }
  return false;
}

/**
 * Whether executing this external-app tool needs the user's explicit
 * confirmation. Reads (get/list/search/fetch) do not; writes do.
 */
export function requiresAppConfirmation(toolSlug: string): boolean {
  return !isReadOnlyAppTool(toolSlug);
}

export function appDisplayName(toolSlug: string): string {
  const upper = toolSlug.trim().toUpperCase();
  for (const [prefix, name] of APP_NAMES) {
    if (upper === prefix || upper.startsWith(`${prefix}_`)) return name;
  }
  const first = upper.split(/[^A-Z0-9]+/).filter(Boolean)[0];
  if (!first) return "التطبيق";
  return first.charAt(0) + first.slice(1).toLowerCase();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function maybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

export function appActionResultFailed(result: unknown): boolean {
  const record = asRecord(result);
  if (!record) return true;
  if (record.error) return true;
  const data = asRecord(record.data);
  if (data?.error) return true;
  const results = Array.isArray(data?.results) ? data.results : [];
  return results.some((item) => {
    const response = asRecord(asRecord(item)?.response);
    return response?.successful === false;
  });
}

/** First Gmail message id returned by a multi-execute result, if any. */
export function appResultMessageId(result: unknown): string | null {
  const record = asRecord(result);
  const data = asRecord(record?.data);
  const results = Array.isArray(data?.results) ? data.results : [];
  for (const item of results) {
    const response = asRecord(asRecord(item)?.response);
    const payload = asRecord(maybeJson(response?.data));
    const id = payload?.id;
    if (typeof id === "string" && id !== "") return id;
  }
  return null;
}

function stringField(
  record: Record<string, unknown>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function cleanErrorText(value: unknown): string | null {
  const record = asRecord(value);
  const raw =
    typeof value === "string"
      ? value
      : record
        ? (stringField(record, ["message", "error", "detail", "reason", "error_description"]) ??
          (record.error ? cleanErrorText(record.error) : null))
        : null;
  if (!raw) return null;
  const text = raw
    .replace(/[{}[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text ? text.slice(0, 220) : null;
}

/** Readable error detail, or null when the result carries no message. */
export function appResultError(result: unknown): string | null {
  const record = asRecord(result);
  if (!record) return null;
  const top = cleanErrorText(record.error);
  if (top) return top;
  const data = asRecord(record.data);
  const mid = cleanErrorText(data?.error);
  if (mid) return mid;
  const results = Array.isArray(data?.results) ? data.results : [];
  for (const item of results) {
    const response = asRecord(asRecord(item)?.response);
    if (response?.successful === false) {
      const fromResponse =
        cleanErrorText(response.error) ??
        cleanErrorText(asRecord(maybeJson(response.data))?.error) ??
        cleanErrorText(response.data);
      if (fromResponse) return fromResponse;
    }
  }
  return null;
}

/** Raw `response.data` payloads, one per executed tool, JSON strings decoded. */
export function appResultPayloads(result: unknown): unknown[] {
  const record = asRecord(result);
  if (!record) return [];
  const data = asRecord(record.data);
  const results = Array.isArray(data?.results) ? data.results : [];
  if (results.length > 0) {
    return results
      .map((item) => maybeJson(asRecord(asRecord(item)?.response)?.data))
      .filter((item) => item !== null && item !== undefined);
  }
  const direct = maybeJson(record.data ?? record);
  return direct === null || direct === undefined ? [] : [direct];
}

function truncate(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

function rawDate(value: unknown, depth = 0): string | null {
  if (depth > 3) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d{10,13}$/.test(trimmed)) {
      const numeric = Number(trimmed);
      const ms = trimmed.length >= 12 ? numeric : numeric * 1000;
      const date = new Date(ms);
      return Number.isNaN(date.getTime()) ? null : date.toISOString();
    }
    return trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value >= 1e12 ? value : value * 1000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const record = asRecord(value);
  if (record) {
    for (const key of ["dateTime", "date", "start", "timestamp", "value"]) {
      if (!(key in record)) continue;
      const nested = rawDate(record[key], depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

function shortDate(value: unknown): string | null {
  const raw = rawDate(value);
  if (!raw) return null;
  const iso = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(raw);
  if (iso) return `${iso[1]}${iso[2] ? ` ${iso[2]}` : ""}`;
  const parsed = Date.parse(raw);
  if (!Number.isNaN(parsed)) {
    const formatted = new Date(parsed).toISOString();
    return `${formatted.slice(0, 10)} ${formatted.slice(11, 16)}`;
  }
  return truncate(raw, 24);
}

function headerValue(item: Record<string, unknown>, name: string): string | null {
  const payload = asRecord(item.payload);
  const headers = Array.isArray(payload?.headers)
    ? payload.headers
    : Array.isArray(item.headers)
      ? item.headers
      : [];
  for (const header of headers) {
    const record = asRecord(header);
    if (
      record &&
      typeof record.name === "string" &&
      record.name.toLowerCase() === name.toLowerCase() &&
      typeof record.value === "string" &&
      record.value.trim()
    ) {
      return record.value.trim();
    }
  }
  return null;
}

const URL_KEYS = [
  "url",
  "html_url",
  "web_url",
  "htmlLink",
  "alternateLink",
  "link",
  "permalink",
  "preview_url",
  "design_url",
  "edit_url",
  "file_url",
];

function collectUrls(value: unknown, out: string[], depth = 0): void {
  if (depth > 4 || out.length >= 3) return;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (out.length >= 3) break;
      collectUrls(item, out, depth + 1);
    }
    return;
  }
  const record = asRecord(value);
  if (!record) return;
  for (const [key, child] of Object.entries(record)) {
    if (out.length >= 3) break;
    if (
      typeof child === "string" &&
      /^https?:\/\//i.test(child) &&
      (URL_KEYS.includes(key) || /url|link|href|permalink|web/i.test(key))
    ) {
      if (!out.includes(child)) out.push(child);
    } else if (typeof child === "object" && child !== null) {
      collectUrls(child, out, depth + 1);
    }
  }
}

const COLLECTION_KEYS = [
  "messages",
  "threads",
  "items",
  "results",
  "files",
  "events",
  "channels",
  "pages",
  "emails",
  "records",
  "rows",
  "list",
  "data",
  "entries",
  "repositories",
  "repos",
  "issues",
  "pull_requests",
  "designs",
  "tasks",
  "notes",
  "documents",
  "comments",
  "contacts",
  "conversations",
  "users",
  "teams",
  "boards",
  "cards",
  "posts",
];

function extractItems(
  value: unknown,
  depth = 0,
): Array<Record<string, unknown>> | null {
  if (depth > 4 || value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    const items: Array<Record<string, unknown>> = [];
    for (const entry of value.slice(0, 200)) {
      const decoded = maybeJson(entry);
      const record = asRecord(decoded);
      if (record) items.push(record);
      else if (typeof decoded === "string" || typeof decoded === "number") {
        items.push({ name: String(decoded) });
      }
    }
    return items;
  }
  const record = asRecord(maybeJson(value));
  if (!record) return null;
  for (const key of COLLECTION_KEYS) {
    if (!(key in record)) continue;
    const child = record[key];
    if (Array.isArray(child)) return extractItems(child, depth + 1);
    if (asRecord(child)) {
      const found = extractItems(child, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function notionTitle(item: Record<string, unknown>): string | null {
  const properties = asRecord(item.properties);
  if (!properties) return null;
  for (const value of Object.values(properties)) {
    const property = asRecord(value);
    const parts = property?.title;
    if (!Array.isArray(parts)) continue;
    const text = parts
      .map((part) => {
        const record = asRecord(part);
        const textObj = asRecord(record?.text);
        if (typeof record?.plain_text === "string") return record.plain_text;
        if (typeof textObj?.content === "string") return textObj.content;
        return "";
      })
      .join("")
      .trim();
    if (text) return text;
  }
  return null;
}

function itemTitle(item: Record<string, unknown>): string | null {
  return (
    stringField(item, [
      "subject",
      "title",
      "name",
      "full_name",
      "summary",
      "file_name",
      "filename",
      "display_name",
      "snippet",
      "messageText",
      "message_text",
      "text",
      "body",
      "description",
      "channel_name",
      "fullName",
    ]) ??
    notionTitle(item) ??
    headerValue(item, "Subject") ??
    headerValue(item, "From")
  );
}

function itemSender(item: Record<string, unknown>): string | null {
  const direct = stringField(item, [
    "from",
    "sender",
    "from_email",
    "from_name",
    "author",
    "author_name",
    "owner",
    "user",
    "created_by",
    "organiser",
    "organizer",
    "channel",
  ]);
  if (direct) return direct;
  const fromObj = asRecord(item.from);
  if (fromObj) {
    const nested = stringField(fromObj, ["email", "name", "emailAddress", "address"]);
    if (nested) return nested;
  }
  return headerValue(item, "From");
}

function itemDate(item: Record<string, unknown>): string | null {
  return (
    shortDate(
      item.date ??
        item.internal_date ??
        item.internalDate ??
        item.messageTimestamp ??
        item.message_timestamp ??
        item.created_at ??
        item.updated_at ??
        item.start ??
        item.start_time ??
        item.startTime ??
        item.due ??
        item.due_date,
    ) ?? shortDate(headerValue(item, "Date"))
  );
}

function itemSnippet(item: Record<string, unknown>, title: string): string | null {
  const candidate = stringField(item, [
    "snippet",
    "description",
    "subtitle",
    "summary",
    "messageText",
    "message_text",
    "text",
    "content",
  ]);
  if (!candidate) return null;
  const clean = candidate.replace(/\s+/g, " ").trim();
  if (!clean || clean === title) return null;
  return truncate(clean, 130);
}

function withUrls(text: string, urls: readonly string[]): string {
  const extra = urls.filter((url) => !text.includes(url)).slice(0, 2);
  if (extra.length === 0) return text;
  return `${text}\n${extra.map((url) => `رابط: ${url}`).join("\n")}`;
}

function formatItems(app: string, items: readonly Record<string, unknown>[]): string {
  if (items.length === 0) return `ما لقيتش نتائج في ${app}.`;
  const shown = items.slice(0, 6);
  const header =
    items.length > shown.length
      ? `لقيت ${items.length} نتيجة في ${app} (نعرض ${shown.length}):`
      : `لقيت ${items.length} نتيجة في ${app}:`;
  const lines: string[] = [header];
  shown.forEach((item, index) => {
    const title = truncate(itemTitle(item) ?? "بدون عنوان", 110);
    const sender = itemSender(item);
    const date = itemDate(item);
    const meta = [sender ? truncate(sender, 60) : "", date ?? ""].filter(Boolean).join(" - ");
    lines.push(`${index + 1}. ${title}${meta ? ` (${meta})` : ""}`);
    const snippet = itemSnippet(item, title);
    if (snippet) lines.push(`   ${snippet}`);
  });
  return truncate(lines.join("\n"), 1_600);
}

const RECORD_LABELS: Record<string, string> = {
  login: "المستخدم",
  username: "المستخدم",
  name: "الاسم",
  full_name: "الاسم",
  email: "البريد",
  subject: "الموضوع",
  title: "العنوان",
  description: "الوصف",
  bio: "نبذة",
  url: "الرابط",
  html_url: "الرابط",
  htmlLink: "الرابط",
  web_url: "الرابط",
  location: "المكان",
  company: "الشركة",
  public_repos: "المستودعات العامة",
  followers: "المتابعون",
  created_at: "تاريخ الإنشاء",
  updated_at: "آخر تحديث",
};

function formatSingleRecord(payload: unknown): string | null {
  let record = asRecord(maybeJson(payload));
  if (!record) return null;
  const nested = asRecord(record.data);
  if (nested && Object.keys(record).length === 1) record = nested;
  const lines: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    const label = RECORD_LABELS[key];
    if (!label || value === null || value === undefined) continue;
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      const text = String(value).trim();
      if (text) lines.push(`${label}: ${truncate(text, 180)}`);
    }
  }
  return lines.length > 0 ? lines.join("\n") : null;
}

export interface AppResultSummary {
  ok: boolean;
  text: string;
}

/**
 * Turns any Composio result into a short Arabic summary safe to show in
 * WhatsApp and cheap to feed back to the model. Pure and deterministic.
 */
export function summarizeAppResult(
  toolSlug: string,
  result: unknown,
): AppResultSummary {
  const app = appDisplayName(toolSlug);
  if (appActionResultFailed(result)) {
    const detail = appResultError(result);
    return {
      ok: false,
      text: detail
        ? `ما نجحتش العملية في ${app}: ${detail}`
        : `ما نجحتش العملية في ${app}.`,
    };
  }

  const payloads = appResultPayloads(result);
  const urls: string[] = [];
  for (const payload of payloads) collectUrls(payload, urls);

  if (isReadOnlyAppTool(toolSlug)) {
    const items: Array<Record<string, unknown>> = [];
    for (const payload of payloads) {
      const found = extractItems(payload);
      if (found) {
        for (const item of found.slice(0, 200)) items.push(item);
      }
    }
    if (items.length > 0) {
      return { ok: true, text: withUrls(formatItems(app, items), urls) };
    }
    const details = payloads
      .map((payload) => formatSingleRecord(payload))
      .filter((line): line is string => Boolean(line));
    if (details.length > 0) {
      return { ok: true, text: truncate(withUrls(details.join("\n"), urls), 1_600) };
    }
    return { ok: true, text: `ما لقيتش نتائج في ${app}.` };
  }

  const lines = [`تنفّذت العملية في ${app} بنجاح.`];
  if (urls.length > 0) lines.push(`الرابط: ${urls[0]}`);
  return { ok: true, text: lines.join("\n") };
}
