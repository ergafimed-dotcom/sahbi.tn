/**
 * Per-phone discussion memory on local disk (data/discuss/<phone>.md).
 *
 * One markdown file per WhatsApp number: a compact, human-readable
 * transcript that is loaded (tail only) at the start of every fast
 * reply, so answers stay continuous per user without forwarding the
 * shared OpenBot agent's whole chat history on every message.
 * The database (messages table) remains the durable archive; this
 * file is the hot working memory. Never commit data/discuss/.
 */

import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export type DiscussRole = "user" | "assistant";

export interface DiscussTurn {
  role: "user" | "model";
  text: string;
}

const MAX_TURN_CHARS = 1000;
const LOAD_TAIL_CHARS = 2400;
const HISTORY_TURNS = 8;

export function discussDir(baseDir = process.cwd()): string {
  return join(baseDir, "data", "discuss");
}

export function discussFileFor(phone: string, baseDir = process.cwd()): string {
  const digits = phone.replace(/\D/g, "") || "unknown";
  return join(discussDir(baseDir), `${digits}.md`);
}

function cleanLine(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_TURN_CHARS);
}

/** Appends one turn to the sender's file, creating it with a header first. */
export async function appendDiscussTurn(
  phone: string,
  role: DiscussRole,
  content: string,
  baseDir = process.cwd(),
): Promise<void> {
  const file = discussFileFor(phone, baseDir);
  await mkdir(discussDir(baseDir), { recursive: true });
  let existed = true;
  try {
    await readFile(file, "utf8");
  } catch {
    existed = false;
  }
  const stamp = new Date().toISOString();
  const line = `- [${stamp}] ${role}: ${cleanLine(content)}\n`;
  const { appendFile } = await import("node:fs/promises");
  await appendFile(file, existed ? line : `# Discussion ${phone}\n\n${line}`, "utf8");
}

/** Loads the tail of one sender's file ("" when there is no history yet). */
export async function loadDiscussTail(
  phone: string,
  baseDir = process.cwd(),
  maxChars = LOAD_TAIL_CHARS,
): Promise<string> {
  let content: string;
  try {
    content = await readFile(discussFileFor(phone, baseDir), "utf8");
  } catch {
    return "";
  }
  if (content.length <= maxChars) return content.trim();
  const tail = content.slice(-maxChars);
  const firstBreak = tail.indexOf("\n");
  return (firstBreak >= 0 ? tail.slice(firstBreak + 1) : tail).trim();
}

const COMPACT_AFTER_TURNS = 60;
const COMPACT_KEEP_TURNS = 20;

/**
 * Compacts a long per-phone file in place: everything before the kept
 * tail collapses into a short summary block (turn counts, first user
 * message), so loading the tail stays cheap forever. Returns true when
 * a rewrite happened. Deterministic and offline — no model call.
 */
export async function compactDiscussFile(
  phone: string,
  baseDir = process.cwd(),
): Promise<boolean> {
  const file = discussFileFor(phone, baseDir);
  let content: string;
  try {
    content = await readFile(file, "utf8");
  } catch {
    return false;
  }

  const lines = content.split("\n");
  const turnIndexes: number[] = [];
  const turns: Array<{ role: string; text: string }> = [];
  lines.forEach((line, index) => {
    const match = /^- \[[^\]]+\] (user|assistant): (.*)$/.exec(line.trim());
    if (match?.[1] && match[2]) {
      turnIndexes.push(index);
      turns.push({ role: match[1], text: match[2] });
    }
  });
  if (turns.length <= COMPACT_AFTER_TURNS) return false;

  const dropped = turns.slice(0, -COMPACT_KEEP_TURNS);
  const userCount = dropped.filter((t) => t.role === "user").length;
  const firstUser = dropped.find((t) => t.role === "user")?.text.slice(0, 160) ?? "";
  const summary = [
    "",
    `## ملخص المحادثة (${new Date().toISOString().slice(0, 10)})`,
    `- ${dropped.length} دورة سابقة مختصرة (${userCount} من المستخدم)`,
    firstUser ? `- أول رسالة: ${firstUser}` : "",
    "",
  ]
    .filter(Boolean)
    .join("\n");

  const keepFromLine = turnIndexes[turns.length - COMPACT_KEEP_TURNS] ?? lines.length;
  const kept = lines.slice(keepFromLine).join("\n");
  const header = lines[0]?.startsWith("# Discussion") ? `${lines[0]}\n` : "";
  const { writeFile } = await import("node:fs/promises");
  await writeFile(file, `${header}${summary}\n${kept}`, "utf8");
  return true;
}

/**
 * Removes the turns that mention a forgotten fact (or memory markers for a
 * full wipe), so the model cannot quote back what the user just deleted.
 * Returns how many lines were dropped.
 */
export async function forgetDiscussLines(
  phone: string,
  terms: string[],
  baseDir = process.cwd(),
): Promise<number> {
  const file = discussFileFor(phone, baseDir);
  let content: string;
  try {
    content = await readFile(file, "utf8");
  } catch {
    return 0;
  }
  const lowered = terms.map((term) => term.trim().toLowerCase()).filter(Boolean);
  if (lowered.length === 0) return 0;
  const lines = content.split("\n");
  const kept = lines.filter((line) => !lowered.some((term) => line.toLowerCase().includes(term)));
  const removed = lines.length - kept.length;
  if (removed > 0) {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(file, kept.join("\n"), "utf8");
  }
  return removed;
}

/** Parses the tail back into alternating Gemini history turns. */
export function parseDiscussHistory(tail: string): DiscussTurn[] {
  const turns: DiscussTurn[] = [];
  for (const line of tail.split("\n")) {
    const match = /^- \[[^\]]+\] (user|assistant): (.*)$/.exec(line.trim());
    const role = match?.[1];
    const text = match?.[2];
    if (!role || !text) continue;
    turns.push({ role: role === "assistant" ? "model" : "user", text });
  }
  return turns.slice(-HISTORY_TURNS);
}
