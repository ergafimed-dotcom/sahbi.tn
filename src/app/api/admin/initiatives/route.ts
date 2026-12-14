/**
 * Protected initiative monitoring and controls.
 *
 * Protected by SAHBI_MCP_SECRET, like the MCP endpoint:
 *   Authorization: Bearer <SAHBI_MCP_SECRET>
 *
 * GET  -> global switch, limits and one row per tracked conversation
 *         (sent today vs daily max, last initiative, last template, paused)
 * POST -> { action: "pause" | "resume", userId } or
 *         { action: "global", enabled }
 */

import { z } from "zod";

import { tunisDay } from "@/initiatives/store";
import { botConfigNumber, getBotConfig, setBotConfig } from "@/lib/config/bot-config";
import { maskPhone } from "@/lib/phone";
import { getSupabaseAdmin } from "@/lib/supabase/client";
import { isMcpAuthorized } from "@/mcp/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pause"), userId: z.string().regex(UUID, "userId invalide.") }),
  z.object({ action: z.literal("resume"), userId: z.string().regex(UUID, "userId invalide.") }),
  z.object({ action: z.literal("global"), enabled: z.boolean() }),
]);

interface InitiativeRow {
  user_id: string;
  last_sent_at: string | null;
  last_template: string | null;
  sent_today: number;
  day: string;
  paused?: boolean;
  updated_at: string;
}

function unauthorized(): Response {
  return Response.json({ error: "Unauthorized" }, { status: 401 });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function GET(request: Request): Promise<Response> {
  if (!isMcpAuthorized(request)) return unauthorized();

  const admin = getSupabaseAdmin();
  const config = await getBotConfig();
  const dailyMax = botConfigNumber(config, "weights.initiative_daily_max", 3);
  const windowHours = botConfigNumber(config, "weights.initiative_window_hours", 20);
  const quietMinutes = botConfigNumber(config, "weights.initiative_quiet_minutes", 90);
  const minGapHours = botConfigNumber(config, "weights.initiative_min_gap_hours", 3);
  const enabled = config["initiative.enabled"] !== false;

  const { data, error } = await admin
    .from("conversation_initiatives")
    // `*`: the dashboard also works before 0026 (paused column) is applied.
    .select("*")
    .order("last_sent_at", { ascending: false, nullsFirst: false })
    .order("updated_at", { ascending: false })
    .limit(100);

  if (error) return Response.json({ error: error.message }, { status: 500 });

  const rows = (data ?? []) as InitiativeRow[];
  const ids = rows.map((row) => row.user_id);
  const users = new Map<string, string>();
  const names = new Map<string, string>();
  const balances = new Map<string, { credits: number; plan: string }>();

  if (ids.length > 0) {
    const [userRes, nameRes] = await Promise.all([
      admin.from("users").select("id, phone").in("id", ids),
      admin
        .from("preferences")
        .select("user_id, value")
        .eq("key", "profile:name")
        .in("user_id", ids),
    ]);
    for (const row of (userRes.data ?? []) as Array<{ id: string; phone: string }>) {
      users.set(row.id, row.phone);
    }
    for (const row of (nameRes.data ?? []) as Array<{ user_id: string; value: string }>) {
      names.set(row.user_id, row.value);
    }

    const phones = [...users.values()];
    if (phones.length > 0) {
      const { data: identities } = await admin
        .from("account_identities")
        .select("phone, account_id")
        .in("phone", phones);
      const links = (identities ?? []) as Array<{ phone: string; account_id: string }>;
      const accountIds = [...new Set(links.map((row) => row.account_id))];
      const byAccount = new Map<string, { credits: number; plan: string }>();
      if (accountIds.length > 0) {
        const { data: accounts } = await admin
          .from("accounts")
          .select("id, credits, plan")
          .in("id", accountIds);
        for (const row of (accounts ?? []) as Array<{
          id: string;
          credits: number;
          plan: string;
        }>) {
          byAccount.set(row.id, { credits: row.credits, plan: row.plan });
        }
      }
      for (const link of links) {
        const balance = byAccount.get(link.account_id);
        if (balance) balances.set(link.phone, balance);
      }
    }
  }

  const today = tunisDay();
  return Response.json({
    global: { enabled },
    limits: { dailyMax, windowHours, quietMinutes, minGapHours },
    conversations: rows.map((row) => {
      const phone = users.get(row.user_id) ?? "";
      const balance = balances.get(phone);
      return {
        userId: row.user_id,
        phone: phone ? maskPhone(phone) : null,
        name: names.get(row.user_id) ?? null,
        plan: balance?.plan ?? null,
        credits: balance?.credits ?? null,
        sentToday: row.day === today ? row.sent_today : 0,
        dailyMax,
        lastSentAt: row.last_sent_at,
        lastTemplate: row.last_template,
        paused: row.paused ?? false,
        updatedAt: row.updated_at,
      };
    }),
  });
}

export async function POST(request: Request): Promise<Response> {
  if (!isMcpAuthorized(request)) return unauthorized();

  const body = await request.json().catch(() => null);
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Bad request", issues: parsed.error.issues.map((issue) => issue.message) },
      { status: 400 },
    );
  }

  if (parsed.data.action === "global") {
    try {
      const stored = await setBotConfig("initiative.enabled", parsed.data.enabled);
      return Response.json({
        ok: true,
        global: { enabled: parsed.data.enabled },
        updatedAt: stored.updatedAt,
      });
    } catch (error) {
      return Response.json({ error: message(error) }, { status: 500 });
    }
  }

  const paused = parsed.data.action === "pause";
  const { error } = await getSupabaseAdmin()
    .from("conversation_initiatives")
    .upsert(
      { user_id: parsed.data.userId, paused, updated_at: new Date().toISOString() },
      { onConflict: "user_id" },
    );

  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ ok: true, user: { userId: parsed.data.userId, paused } });
}
