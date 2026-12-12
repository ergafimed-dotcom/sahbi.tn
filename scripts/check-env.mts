#!/usr/bin/env node
/**
 * Pre-deploy preflight: `npm run check:env`.
 *
 * 1. loads .env.local / .env when present,
 * 2. validates the required server variables,
 * 3. confirms Supabase connectivity and the migrated schema/RPCs.
 *
 * Requires Node >= 22.18 (native TypeScript type stripping).
 */

import { existsSync } from "node:fs";

import { createClient } from "@supabase/supabase-js";

import {
  RECOMMENDED_SERVER_ENV,
  REQUIRED_SERVER_ENV,
  SERVER_ENV,
} from "../src/lib/contracts/env.ts";

const PROBE_USER_ID = "00000000-0000-0000-0000-000000000000";
const PROBE_USAGE_DATE = "1970-01-01";
const PROBE_LIMIT = 0;

function loadLocalEnv(): void {
  for (const file of [".env.local", ".env"]) {
    if (!existsSync(file)) continue;
    try {
      process.loadEnvFile(file);
      console.log(`[env] loaded ${file}`);
    } catch (error) {
      console.warn(`[warn] could not load ${file}: ${String(error)}`);
    }
    return;
  }
  console.log("[env] no .env.local/.env found - using the current process environment");
}

function checkVariables(): string[] {
  const errors: string[] = [];

  for (const key of REQUIRED_SERVER_ENV) {
    if (!process.env[key]?.trim()) errors.push(`missing required variable: ${key}`);
  }
  for (const key of RECOMMENDED_SERVER_ENV) {
    if (!process.env[key]?.trim()) {
      console.warn(`[warn] ${key} is not set - the MCP bridge (/api/mcp) will refuse requests`);
    }
  }
  if (!process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.trim()) {
    console.warn("[warn] NEXT_PUBLIC_WHATSAPP_NUMBER is not set - the landing CTA stays disabled");
  }

  const metaKeys = [
    SERVER_ENV.whatsappVerifyToken,
    SERVER_ENV.whatsappAppSecret,
    SERVER_ENV.whatsappAccessToken,
    SERVER_ENV.whatsappPhoneNumberId,
  ] as const;
  const missingMeta = metaKeys.filter((key) => !process.env[key]?.trim());
  if (missingMeta.length > 0) {
    console.warn(
      `[warn] public Meta gateway disabled: missing ${missingMeta.join(", ")}`,
    );
  }

  const openbotKeys = [
    SERVER_ENV.openbotLocalUrl,
    SERVER_ENV.openbotLocalToken,
    SERVER_ENV.openbotAgentId,
  ] as const;
  const missingOpenBot = openbotKeys.filter((key) => !process.env[key]?.trim());
  if (missingOpenBot.length > 0) {
    console.warn(`[warn] OpenBot forwarding disabled: missing ${missingOpenBot.join(", ")}`);
  }

  return errors;
}

async function checkDatabase(): Promise<string[]> {
  const url = process.env[SERVER_ENV.supabaseUrl];
  const key = process.env[SERVER_ENV.supabaseServiceRoleKey];
  if (!url || !key) {
    return ["cannot check the database: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing"];
  }

  try {
    console.log(`[supabase] project: ${new URL(url).host}`);
  } catch {
    console.warn("[warn] SUPABASE_URL is not a valid URL");
  }

  const errors: string[] = [];
  const supabase = createClient(url, key, {
    auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
  });

  const tableProbe = await supabase
    .from("users")
    .select("id", { head: true, count: "exact" })
    .limit(1);
  if (tableProbe.error) {
    errors.push(`cannot read public.users: ${tableProbe.error.message} (is 0001_init.sql applied?)`);
  } else {
    console.log("[db] connected - public.users reachable");
  }

  const rpcProbe = await supabase.rpc("increment_daily_usage", {
    p_user_id: PROBE_USER_ID,
    p_usage_date: PROBE_USAGE_DATE,
    p_limit: PROBE_LIMIT,
  });
  if (rpcProbe.error) {
    errors.push(
      `cannot execute increment_daily_usage: ${rpcProbe.error.message} (check the service_role EXECUTE grant)`,
    );
  } else {
    console.log("[db] increment_daily_usage executable by service_role (no-op probe)");
  }

  const accountProbe = await supabase.rpc("account_summary", { p_code: "CONNECT:probe" });
  if (accountProbe.error) {
    errors.push(
      `cannot execute account_summary: ${accountProbe.error.message} (is 0003_accounts_credits.sql applied?)`,
    );
  } else {
    console.log("[db] account_summary executable by service_role");
  }

  return errors;
}

async function main(): Promise<number> {
  loadLocalEnv();

  const variableErrors = checkVariables();
  if (variableErrors.length > 0) {
    for (const error of variableErrors) console.error(`[fail] ${error}`);
    console.error("[env] preflight failed");
    return 1;
  }
  console.log("[env] required variables present");

  const databaseErrors = await checkDatabase();
  if (databaseErrors.length > 0) {
    for (const error of databaseErrors) console.error(`[fail] ${error}`);
    console.error("[supabase] status: FAIL");
    return 1;
  }
  console.log("[supabase] status: OK");

  console.log("[ok] preflight passed - ready to deploy");
  return 0;
}

process.exitCode = await main();
