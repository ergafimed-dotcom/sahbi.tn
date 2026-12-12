/**
 * OpenBot automation connection.
 *
 * Locally the URL and token change every time OpenBot restarts, and they live
 * in %APPDATA%\OpenBot\automation. Read them at call time instead of trusting a
 * stale .env.local; on a deployed server (no files) fall back to the env vars.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface OpenBotConnection {
  baseUrl: string;
  token: string;
}

export async function resolveOpenBotConnection(input: {
  url?: string | undefined;
  token?: string | undefined;
  appDataDir?: string;
}): Promise<OpenBotConnection | null> {
  const dir =
    input.appDataDir ??
    join(process.env.APPDATA ?? process.env.HOME ?? "", "OpenBot", "automation");

  try {
    const [url, token] = await Promise.all([
      readFile(join(dir, "url"), "utf8"),
      readFile(join(dir, "token"), "utf8"),
    ]);
    if (url.trim() && token.trim()) {
      return { baseUrl: url.trim(), token: token.trim() };
    }
  } catch {
    // No local automation files: use the environment.
  }

  if (input.url?.trim() && input.token?.trim()) {
    return { baseUrl: input.url.trim(), token: input.token.trim() };
  }
  return null;
}
