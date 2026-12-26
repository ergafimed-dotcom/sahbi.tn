/**
 * One-time Telegram webhook registration.
 *
 *   POST /api/telegram/setup   Authorization: Bearer <SAHBI_MCP_SECRET|CRON_SECRET>
 *   GET  /api/telegram/setup   -> current webhook info
 *
 * Requires TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and a public API base:
 * TELEGRAM_WEBHOOK_BASE_URL, else VERCEL_PROJECT_PRODUCTION_URL, else
 * https://sahbi-tn.vercel.app (sahbi.tn/* is a static worker, its /api/* 404s).
 */

import { createHash, timingSafeEqual } from "node:crypto";

import { SERVER_ENV } from "@/lib/contracts/env";
import { getServerEnv } from "@/lib/env/server";
import {
  getTelegramWebhookInfo,
  setTelegramWebhook,
} from "@/telegram/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(request: Request, secrets: string[]): boolean {
  const header = request.headers.get("authorization") ?? "";
  const provided = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim();
  if (!provided) return false;
  const a = createHash("sha256").update(provided, "utf8").digest();
  return secrets.some((secret) => {
    const b = createHash("sha256").update(secret, "utf8").digest();
    return timingSafeEqual(a, b);
  });
}

function readConfig() {
  const env = getServerEnv();
  const token = env[SERVER_ENV.telegramBotToken] ?? "";
  const secret = env[SERVER_ENV.telegramWebhookSecret] ?? "";
  const explicitBase = (env[SERVER_ENV.telegramWebhookBaseUrl] ?? "").trim();
  const vercelHost = (process.env.VERCEL_PROJECT_PRODUCTION_URL ?? "").trim();
  const rawBase =
    explicitBase ||
    (vercelHost ? `https://${vercelHost}` : "https://sahbi-tn.vercel.app");
  const site = rawBase.replace(/\/+$/, "");
  const secrets = [env[SERVER_ENV.sahbiMcpSecret], env[SERVER_ENV.cronSecret]].filter(
    (value): value is string => Boolean(value),
  );
  return { token, secret, site, secrets };
}

export async function GET(request: Request): Promise<Response> {
  try {
    const { token, secrets } = readConfig();
    if (!token) return Response.json({ error: "Telegram not configured" }, { status: 503 });
    if (secrets.length === 0) return Response.json({ error: "Unauthorized" }, { status: 401 });
    if (!authorized(request, secrets)) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const info = await getTelegramWebhookInfo({ token });
    return Response.json({ ok: true, info });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const { token, secret, site, secrets } = readConfig();
    if (!token || !secret) {
      return Response.json(
        { error: "TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET are required." },
        { status: 503 },
      );
    }
    if (secrets.length === 0 || !authorized(request, secrets)) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const url = `${site}/api/telegram/webhook`;
    const result = await setTelegramWebhook(url, secret, { token });
    return Response.json({ ok: true, url, result });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
