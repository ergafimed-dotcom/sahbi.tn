/** Bearer-token authentication for the Sahbi MCP endpoint. */

import { createHash, timingSafeEqual } from "node:crypto";

import { SERVER_ENV } from "@/lib/contracts/env";

function expectedSecret(): string | null {
  const value = process.env[SERVER_ENV.sahbiMcpSecret]?.trim();
  return value && value.length > 0 ? value : null;
}

export function isMcpSecretConfigured(): boolean {
  return expectedSecret() !== null;
}

function safeEquals(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a, "utf8").digest();
  const hashB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(hashA, hashB);
}

/** Accepts `Authorization: Bearer <secret>` or `x-sahbi-mcp-secret`. */
export function isMcpAuthorized(request: Request): boolean {
  const expected = expectedSecret();
  if (!expected) return false;

  const header = request.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim();
  const provided = bearer ?? request.headers.get("x-sahbi-mcp-secret")?.trim();
  if (!provided) return false;

  return safeEquals(provided, expected);
}
