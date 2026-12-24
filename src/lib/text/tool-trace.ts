/**
 * Detects and removes internal tool-call traces that some model glitches emit
 * as plain text instead of native function calls ("declaration:default_api:
 * sahbi_app_list_tools(toolkit:canva)").
 *
 * Such a trace must never reach a user, nor be stored/interpreted as a chat
 * reply. Only our own tool namespace (`sahbi_*`) and the model's internal
 * declaration syntax are matched, so normal code snippets stay untouched.
 */

/** Safe reply when the model produced nothing but a leaked tool-call trace. */
export const TOOL_TRACE_FALLBACK =
  "سمحلي، ما نجحتش نكمّل طلبك توّة. عاود اكتب طلبك بجملة وحدة 🙏";

const FENCED_BLOCK = /```[a-zA-Z0-9_-]*[ \t]*\n[\s\S]*?```/g;
const TRACE_SUBSTRING =
  /\bdeclaration\s*:\s*[\w.-]+\s*:\s*[\w.-]+\s*\([^)\n]*\)|\bdeclaration\s*:\s*[\w.-]+\s*:\s*[\w.-]+|\bdefault_api\s*:\s*sahbi_[a-z0-9_]+\s*\([^)\n]*\)/gi;
const TRACE_LINE =
  /^[ \t]*(?:declaration\s*:\s*[\w.-]+\s*:\s*)?(?:default_api\s*:\s*)?sahbi_[a-z0-9_]+\s*\([^)\n]*\)[ \t]*$/gim;
const TRACE_TAG = /<\s*(?:tool_call|tool_use|function_call)\s*>[\s\S]*?<\s*\/\s*(?:tool_call|tool_use|function_call)\s*>/gi;
const TRACE_JSON_LINE =
  /^[ \t]*\{[^\n]*"(?:name|tool|toolSlug)"\s*:\s*"sahbi_[a-z0-9_]+"[^\n]*\}[ \t]*$/gim;

function isToolTraceBlock(block: string): boolean {
  return /sahbi_[a-z0-9_]+\s*\(|"name"\s*:\s*"sahbi_|declaration\s*:|default_api\s*:/i.test(
    block,
  );
}

/** Removes tool-call traces; returns "" when the reply was only a trace. */
export function stripLeakedToolTraces(text: string): string {
  let cleaned = text.replace(TRACE_TAG, "").replace(FENCED_BLOCK, (block) =>
    isToolTraceBlock(block) ? "" : block,
  );
  const before = cleaned;
  cleaned = cleaned
    .replace(TRACE_SUBSTRING, "")
    .replace(TRACE_LINE, "")
    .replace(TRACE_JSON_LINE, "");
  if (cleaned !== before) {
    // A trace cut out of the middle of a sentence leaves a double space.
    // Normalise only after a removal, and never inside kept code fences.
    let inFence = false;
    cleaned = cleaned
      .split("\n")
      .map((line) => {
        if (/^[ \t]*```/.test(line)) {
          inFence = !inFence;
          return line;
        }
        if (inFence) return line;
        return line.replace(/[ \t]{2,}/g, " ").replace(/^[ \t]+/, "");
      })
      .join("\n");
  }
  return cleaned.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** True when a reply contains (or consists of) an internal tool trace. */
export function hasLeakedToolTrace(text: string): boolean {
  return stripLeakedToolTraces(text) !== text.trim();
}

/**
 * True when the leaked trace names a concrete tool call we can recover:
 *   declaration:default_api:sahbi_app_list_tools(toolkit:canva)
 *   sahbi_app_list_tools({"toolkit":"canva"})
 * Returns null for anything unclear or outside the sahbi_* namespace.
 */
export function parseLeakedToolCall(
  text: string,
): { name: string; args: Record<string, unknown> } | null {
  const match =
    /\b(?:declaration\s*:\s*[\w.-]+\s*:\s*)?(?:default_api\s*:\s*)?(sahbi_[a-z0-9_]+)\s*\(([^)\n]*)\)/i.exec(
      text,
    );
  if (!match) return null;
  const name = match[1] ?? "";
  const rawArgs = (match[2] ?? "").trim();
  if (!rawArgs) return { name, args: {} };

  const jsonCandidate = rawArgs.startsWith("{") ? rawArgs : `{${rawArgs}}`;
  try {
    const parsed = JSON.parse(jsonCandidate) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { name, args: parsed as Record<string, unknown> };
    }
  } catch {
    // fall through to the simple key:value parser below
  }

  const args: Record<string, unknown> = {};
  for (const part of rawArgs.replace(/^\{|\}$/g, "").split(/,\s*(?=[a-zA-Z_][\w-]*\s*[:=])/)) {
    const pair = /^\s*([a-zA-Z_][\w-]*)\s*[:=]\s*(.*?)\s*$/.exec(part);
    if (!pair) return null;
    const key = pair[1] ?? "";
    let value: unknown = (pair[2] ?? "").trim();
    if (typeof value === "string") {
      const unquoted = value.replace(/^["']|["']$/g, "");
      if (/^-?\d+(?:\.\d+)?$/.test(unquoted)) value = Number(unquoted);
      else if (unquoted === "true") value = true;
      else if (unquoted === "false") value = false;
      else if (unquoted === "null") value = null;
      else value = unquoted;
    }
    args[key] = value;
  }
  return { name, args };
}
