/**
 * Locates image attachments the OpenBot app already stored locally, so a
 * text-only agent can still "see" them through Gemini vision.
 *
 * Only app-owned folders are searched (attachment previews/drafts and the
 * shared folder), never arbitrary disk paths. Zero-byte placeholder files
 * and stale images are ignored.
 */

import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

const IMAGE_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export function defaultAttachmentRoots(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string[] {
  const roots: string[] = [];
  if (env.APPDATA) {
    roots.push(join(env.APPDATA, "OpenBot", "attachment-previews"));
    roots.push(join(env.APPDATA, "OpenBot", "attachment-drafts"));
  }
  roots.push(join(home, "OpenBot", "Shared"));
  return roots;
}

export interface ResolvedAttachment {
  path: string;
  mimeType: string;
  bytes: Uint8Array;
}

/**
 * Newest supported image by file name, or the newest fresh one when only
 * `latest` is requested. Returns null instead of guessing.
 */
export async function resolveAttachment(input: {
  filename?: string;
  latest?: boolean;
  roots?: string[];
  maxAgeMs?: number;
  maxBytes?: number;
  now?: number;
}): Promise<ResolvedAttachment | null> {
  const roots = (input.roots ?? defaultAttachmentRoots()).map((root) => resolve(root));
  const maxAge = input.maxAgeMs ?? 15 * 60_000;
  const maxBytes = input.maxBytes ?? 10 * 1024 * 1024;
  const now = input.now ?? Date.now();
  const wanted = input.filename
    ? basename(input.filename.replace(/\\/g, "/"))
    : null;

  let best: { path: string; mimeType: string; mtime: number } | null = null;
  for (const root of roots) {
    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = entry.name.split(".").pop()?.toLowerCase() ?? "";
      const mimeType = IMAGE_MIME[ext];
      if (!mimeType) continue;
      if (wanted && entry.name !== wanted && !entry.name.startsWith(wanted)) continue;
      const full = join(root, entry.name);
      try {
        const info = await stat(full);
        if (!info.isFile() || info.size === 0 || info.size > maxBytes) continue;
        // With no explicit name, only a fresh image can belong to this turn.
        if (!wanted && now - info.mtimeMs > maxAge) continue;
        if (!best || info.mtimeMs > best.mtime) {
          best = { path: full, mimeType, mtime: info.mtimeMs };
        }
      } catch {
        // Unreadable entry: skip.
      }
    }
  }
  if (!best) return null;
  try {
    const bytes = await readFile(best.path);
    if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) return null;
    return { path: best.path, mimeType: best.mimeType, bytes: new Uint8Array(bytes) };
  } catch {
    return null;
  }
}
