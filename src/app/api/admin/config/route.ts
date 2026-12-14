/**
 * Protected bot_config administration.
 *
 * Protected by SAHBI_MCP_SECRET, like the MCP endpoint:
 *   Authorization: Bearer <SAHBI_MCP_SECRET>
 *   (or the x-sahbi-mcp-secret header)
 *
 * GET  -> every setting (database rows + defaults for missing keys)
 * POST -> { updates: [{ key, value } | { key, reset: true }] }
 *
 * Values are type-checked against their default (text, list of texts,
 * number) before they reach `bot_config_set`, and the in-process cache is
 * cleared on every successful write.
 */

import { z } from "zod";

import { setBotConfig } from "@/lib/config/bot-config";
import { DEFAULT_BOT_CONFIG } from "@/lib/config/defaults";
import {
  configCategory,
  validateConfigValue,
} from "@/lib/config/validation";
import { isMcpAuthorized } from "@/mcp/auth";
import { getSupabaseAdmin } from "@/lib/supabase/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const updateSchema = z
  .object({
    key: z.string().trim().min(1).max(120),
    value: z.unknown().optional(),
    reset: z.boolean().optional(),
  })
  .refine((update) => update.reset === true || update.value !== undefined, {
    message: "`value` ou `reset: true` requis.",
  });

const bodySchema = z.object({
  updates: z.array(updateSchema).min(1).max(50),
});

interface ConfigRow {
  key: string;
  value: unknown;
  category: string;
  label: string | null;
  updatedAt: string | null;
}

function unauthorized(): Response {
  return Response.json({ error: "Unauthorized" }, { status: 401 });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function GET(request: Request): Promise<Response> {
  if (!isMcpAuthorized(request)) return unauthorized();

  const { data, error } = await getSupabaseAdmin()
    .from("bot_config")
    .select("key, value, category, label, updated_at")
    .order("category", { ascending: true })
    .order("key", { ascending: true });

  if (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }

  const rows = new Map<string, ConfigRow>();
  for (const row of (data ?? []) as Array<{
    key: string;
    value: unknown;
    category: string;
    label: string | null;
    updated_at: string | null;
  }>) {
    rows.set(row.key, {
      key: row.key,
      value: row.value,
      category: row.category,
      label: row.label,
      updatedAt: row.updated_at,
    });
  }

  // Every known key is listed, even when the database row is missing: the
  // UI must show the effective default instead of hiding the setting.
  for (const [key, value] of Object.entries(DEFAULT_BOT_CONFIG)) {
    if (rows.has(key)) continue;
    rows.set(key, {
      key,
      value,
      category: configCategory(key),
      label: null,
      updatedAt: null,
    });
  }

  return Response.json({
    rows: [...rows.values()].sort((a, b) => a.key.localeCompare(b.key)),
    defaults: DEFAULT_BOT_CONFIG,
  });
}

export async function POST(request: Request): Promise<Response> {
  if (!isMcpAuthorized(request)) return unauthorized();

  const body = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Bad request", issues: parsed.error.issues.map((issue) => issue.message) },
      { status: 400 },
    );
  }

  const results: Array<{
    key: string;
    ok: boolean;
    value?: unknown;
    updatedAt?: string;
    error?: string;
  }> = [];

  for (const update of parsed.data.updates) {
    if (update.reset) {
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_BOT_CONFIG, update.key)) {
        results.push({ key: update.key, ok: false, error: `Clé inconnue : ${update.key}` });
        continue;
      }
      try {
        const value = DEFAULT_BOT_CONFIG[update.key];
        const stored = await setBotConfig(update.key, value);
        results.push({ key: update.key, ok: true, value, updatedAt: stored.updatedAt });
      } catch (error) {
        results.push({ key: update.key, ok: false, error: message(error) });
      }
      continue;
    }

    const checked = validateConfigValue(update.key, update.value);
    if (!checked.ok) {
      results.push({ key: update.key, ok: false, error: checked.error });
      continue;
    }

    try {
      const stored = await setBotConfig(update.key, checked.value);
      results.push({
        key: update.key,
        ok: true,
        value: checked.value,
        updatedAt: stored.updatedAt,
      });
    } catch (error) {
      results.push({ key: update.key, ok: false, error: message(error) });
    }
  }

  return Response.json({ results });
}
