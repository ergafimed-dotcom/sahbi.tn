/**
 * Agent -> user file delivery.
 *
 * When the agent writes a file (image, SVG, PDF...) it answers with the file
 * name. Sending only the name is a broken promise, so the files are located
 * INSIDE the OpenBot shared folder (never elsewhere on disk), only when they
 * are fresh enough to belong to this turn, and then sent as real WhatsApp
 * media by the caller.
 */

import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve, sep } from "node:path";

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

const EXT_GROUP = Object.keys(MIME_BY_EXT).join("|");

/** File names with a supported extension mentioned anywhere in an answer. */
export function parseFileReferences(answer: string): string[] {
  const found = new Set<string>();
  const pattern = new RegExp(
    `([A-Za-z0-9_\\-.\\u0600-\\u06FF]+\\.(?:${EXT_GROUP}))(?![A-Za-z0-9_])`,
    "gi",
  );
  for (const match of answer.matchAll(pattern)) {
    const name = match[1];
    if (name) found.add(name);
  }
  return [...found];
}

/** Where OpenBot writes shared artifacts (configurable for other machines). */
export function agentSharedDir(envValue?: string): string {
  const configured = envValue?.trim();
  return configured && configured.length > 0
    ? resolve(configured)
    : join(homedir(), "OpenBot", "Shared");
}

export interface AgentFile {
  path: string;
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  /** True only for formats WhatsApp can show inline as an image. */
  isImage: boolean;
}

function inside(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(root + sep);
}

/**
 * Real path of a file that truly lives under root. Refuses symlinks and
 * junctions, which a plain string check would follow outside the folder.
 */
async function safeRealPath(rootReal: string, candidate: string): Promise<string | null> {
  try {
    const link = await lstat(candidate);
    if (link.isSymbolicLink()) return null;
    const real = await realpath(candidate);
    return inside(rootReal, real) ? real : null;
  } catch {
    return null;
  }
}

function mimeOf(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

/** Bounded recursive search for a fresh file with this basename. */
async function findFreshUnder(
  root: string,
  filename: string,
  since: number,
): Promise<string | null> {
  const rootReal = await realpath(root).catch(() => root);
  const maxDepth = 5;
  let visited = 0;
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  let best: { path: string; mtime: number } | null = null;
  while (queue.length > 0 && visited < 5000) {
    const { dir, depth } = queue.shift()!;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      visited++;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < maxDepth) queue.push({ dir: full, depth: depth + 1 });
        continue;
      }
      if (entry.name !== filename) continue;
      try {
        const safe = await safeRealPath(rootReal, full);
        if (!safe) continue;
        const info = await stat(safe);
        if (info.mtimeMs < since) continue;
        if (!best || info.mtimeMs > best.mtime) best = { path: safe, mtime: info.mtimeMs };
      } catch {
        // Unreadable entry: ignore.
      }
    }
  }
  return best?.path ?? null;
}

/**
 * Resolves referenced files to real bytes. Every path must stay inside the
 * shared root; stale files and oversized ones are refused.
 */
export async function resolveAgentFiles(input: {
  refs: string[];
  root?: string;
  since?: number;
  maxFiles?: number;
  maxBytes?: number;
}): Promise<AgentFile[]> {
  const root = resolve(input.root ?? agentSharedDir());
  // Without a turn start there is no way to prove a file belongs to this
  // user: refuse rather than risk sending someone else's file.
  if (!input.since) return [];
  const since = input.since;
  const rootReal = await realpath(root).catch(() => root);
  const maxFiles = input.maxFiles ?? 3;
  const maxBytes = input.maxBytes ?? 16 * 1024 * 1024;
  const seen = new Set<string>();
  const files: AgentFile[] = [];

  for (const ref of input.refs) {
    if (files.length >= maxFiles) break;
    const normalized = ref.replace(/\\/g, "/");
    const direct = isAbsolute(normalized) ? resolve(normalized) : resolve(root, normalized);
    const candidates = [direct, resolve(root, basename(normalized))];

    let chosen: string | null = null;
    for (const candidate of candidates) {
      if (!inside(root, candidate) || seen.has(candidate)) continue;
      try {
        const safe = await safeRealPath(rootReal, candidate);
        if (!safe) continue;
        const info = await stat(safe);
        if (!info.isFile() || info.size > maxBytes) continue;
        if (info.mtimeMs < since) continue;
        chosen = safe;
        break;
      } catch {
        // Try the next candidate.
      }
    }
    if (!chosen && since > 0) {
      chosen = await findFreshUnder(root, basename(normalized), since);
    }
    if (!chosen || seen.has(chosen)) continue;

    try {
      const bytes = await readFile(chosen);
      if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) continue;
      seen.add(chosen);
      const mimeType = mimeOf(chosen);
      files.push({
        path: chosen,
        filename: basename(chosen).replace(/[^\w.\-\u0600-\u06FF]/g, "_").slice(0, 120),
        mimeType,
        bytes: new Uint8Array(bytes),
        isImage: mimeType === "image/png" || mimeType === "image/jpeg",
      });
    } catch {
      // Unreadable file: skip.
    }
  }
  return files;
}
