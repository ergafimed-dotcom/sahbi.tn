#!/usr/bin/env node
/**
 * One-command Telegram bot setup for Sahbi.
 *
 * Put TELEGRAM_BOT_TOKEN=... in `.env` or `.env.local` (or paste it when the
 * script asks), then run it from the terminal (`npm run telegram:setup`) or
 * double-click `setup-telegram.cmd`. The script:
 *   1. validates the token with Telegram `getMe` and derives the @username;
 *   2. creates TELEGRAM_WEBHOOK_SECRET if missing (saved to .env.local);
 *   3. checks that migration 0044 (`telegram_links`) is applied, and helps
 *      apply it once in Supabase if not;
 *   4. pushes the env vars to Vercel Production (TELEGRAM_BOT_TOKEN,
 *      TELEGRAM_WEBHOOK_SECRET, TELEGRAM_BOT_USERNAME,
 *      NEXT_PUBLIC_TELEGRAM_BOT_USERNAME + optional cost controls);
 *   5. redeploys Production on Vercel;
 *   6. registers the Telegram webhook via POST /api/telegram/setup and
 *      verifies it with getWebhookInfo.
 *
 * Usage: node scripts/telegram-setup.mjs [--dry-run] [--no-deploy]
 */

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_BASE_URL = "https://sahbi-tn.vercel.app";
const MIGRATION = path.join(ROOT, "supabase", "migrations", "0044_telegram_links.sql");
const LOCAL_ENV = path.join(ROOT, ".env.local");
const SHARED_ENV = path.join(ROOT, ".env");

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has("--dry-run");
const NO_DEPLOY = args.has("--no-deploy");

/** Optional extra cost-control variables pushed only when present locally. */
const OPTIONAL_VARS = [
  "TELEGRAM_WEBHOOK_BASE_URL",
  "WHATSAPP_ACK_DELAY_MS",
  "WHATSAPP_SERVICE_QUOTA_ALERT",
  "WHATSAPP_REMINDER_TEMPLATE_ENABLED",
];

function log(line = "") {
  console.log(line);
}

function parseEnvText(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("export ")) line = line.slice(7).trim();
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value
          .replace(/\\n/g, "\n")
          .replace(/\\r/g, "\r")
          .replace(/\\t/g, "\t")
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, "\\");
      }
    }
    out[key] = value;
  }
  return out;
}

function readEnvFile(file) {
  return existsSync(file) ? parseEnvText(readFileSync(file, "utf8")) : {};
}

const sharedEnv = readEnvFile(SHARED_ENV);
const localEnv = readEnvFile(LOCAL_ENV);

/** .env.local overrides .env; empty values fall back to the other file. */
function envValue(key) {
  const fromProcess = (process.env[key] ?? "").trim();
  if (fromProcess) return fromProcess;
  const local = (localEnv[key] ?? "").trim();
  if (local) return local;
  return (sharedEnv[key] ?? "").trim();
}

/** Writes/updates keys in .env.local (gitignored) so reruns stay idempotent. */
function saveLocalEnv(updates) {
  if (DRY_RUN) return;
  const exists = existsSync(LOCAL_ENV);
  const original = exists ? readFileSync(LOCAL_ENV, "utf8") : "";
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const hadTrailingNewline = original.length === 0 || /\r?\n$/.test(original);
  const lines = original.length > 0 ? original.split(/\r?\n/) : [];
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();

  for (const [key, value] of Object.entries(updates)) {
    const pattern = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`);
    const idx = lines.findIndex((line) => pattern.test(line));
    const nextLine = `${key}=${value}`;
    if (idx >= 0) {
      lines[idx] = nextLine;
    } else {
      if (lines.length > 0 && lines[lines.length - 1].trim() !== "") lines.push("");
      lines.push(nextLine);
    }
  }
  writeFileSync(LOCAL_ENV, lines.join(eol) + (hadTrailingNewline ? eol : ""), "utf8");
}

function runVercel(vercelArgs, options = {}) {
  // Passing one shell command string avoids Node's shell+args deprecation
  // warning on Windows; every arg here is a plain flag or env-var name.
  const line = ["vercel", ...vercelArgs]
    .map((arg) => (/^[A-Za-z0-9_./:=@-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`))
    .join(" ");
  return spawnSync(line, {
    cwd: ROOT,
    shell: true,
    encoding: "utf8",
    input: options.input,
    timeout: options.timeout ?? 300_000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
  });
}

function tail(text, lines = 8) {
  return String(text ?? "")
    .trim()
    .split(/\r?\n/)
    .slice(-lines)
    .join("\n");
}

function openPath(target) {
  if (process.platform === "win32") {
    spawnSync("cmd", ["/c", "start", "", target], { cwd: ROOT });
  }
}

function copyToClipboard(text) {
  if (process.platform !== "win32") return false;
  const res = spawnSync("clip", [], { input: text, encoding: "utf8", shell: true });
  return res.status === 0;
}

async function checkTable() {
  const supabaseUrl = (envValue("SUPABASE_URL") || "").replace(/\/+$/, "");
  const serviceKey =
    envValue("SUPABASE_SERVICE_ROLE_KEY") || envValue("SUPABASE_KEY");
  if (!supabaseUrl || !serviceKey) return { state: "unknown", ref: null };
  let ref = null;
  try {
    ref = new URL(supabaseUrl).hostname.split(".")[0] ?? null;
  } catch {
    ref = null;
  }
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/telegram_links?select=chat_id&limit=1`,
      {
        headers: {
          apikey: serviceKey,
          authorization: `Bearer ${serviceKey}`,
        },
        cache: "no-store",
      },
    );
    if (res.status === 404) return { state: "missing", ref };
    if (res.ok) return { state: "ready", ref };
    return { state: "unknown", ref, status: res.status };
  } catch {
    return { state: "unknown", ref };
  }
}

function sqlEditorUrl(ref) {
  return ref
    ? `https://supabase.com/dashboard/project/${ref}/sql/new`
    : "https://supabase.com/dashboard";
}

async function waitFor(url, predicate, timeoutMs) {
  const started = Date.now();
  for (;;) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (predicate(res.status)) return res.status;
    } catch {
      // retry
    }
    if (Date.now() - started > timeoutMs) return null;
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
}

async function main() {
  const interactive = Boolean(input.isTTY);
  const rl = interactive
    ? createInterface({ input, output })
    : null;
  const ask = async (question) => (rl ? (await rl.question(question)).trim() : "");

  try {
    log("=== إعداد بوت Sahbi على Telegram ===");
    log();

    // 1. Token: from .env / .env.local, or ask and save.
    let token = envValue("TELEGRAM_BOT_TOKEN");
    if (!token) {
      if (!rl) {
        throw new Error(
          "TELEGRAM_BOT_TOKEN مفقود. زيدو في .env أو .env.local ثم عاود شغّل السكريبت.",
        );
      }
      token = await ask(
        "الصق TELEGRAM_BOT_TOKEN متاع BotFather (توّة نكتبوه في .env.local): ",
      );
      if (!token) throw new Error("ما عطيتش token.");
    }
    if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) {
      throw new Error(
        "TELEGRAM_BOT_TOKEN ما يبداش صحيح (لازم يكون على شكل 123456:AA...). تحقق منو وعاود.",
      );
    }
    if (envValue("TELEGRAM_BOT_TOKEN") !== token) {
      saveLocalEnv({ TELEGRAM_BOT_TOKEN: token });
    }

    // 2. Validate the token with getMe and derive the bot username.
    log("➡️  نتثبتو من التوكن مع Telegram…");
    let me;
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data?.ok || !data?.result?.username) {
        throw new Error(data?.description || `HTTP ${res.status}`);
      }
      me = data.result;
    } catch (error) {
      throw new Error(
        `Telegram رفض التوكن: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const username = String(me.username).replace(/^@/, "");
    log(`✅ البوت: @${username} (${me.first_name ?? "Sahbi"})`);

    // 3. Webhook secret: reuse or generate once and persist.
    let webhookSecret = envValue("TELEGRAM_WEBHOOK_SECRET");
    if (!/^[A-Za-z0-9_-]{16,256}$/.test(webhookSecret)) {
      webhookSecret = randomBytes(32).toString("hex");
      log("🔐 تولّد TELEGRAM_WEBHOOK_SECRET جديد و انحفظ في .env.local.");
      saveLocalEnv({ TELEGRAM_WEBHOOK_SECRET: webhookSecret });
    }

    // Keep the env file in sync so a rerun uses the same username.
    const syncUpdates = {};
    if (envValue("TELEGRAM_BOT_USERNAME") !== username) {
      syncUpdates.TELEGRAM_BOT_USERNAME = username;
    }
    if (envValue("NEXT_PUBLIC_TELEGRAM_BOT_USERNAME") !== username) {
      syncUpdates.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME = username;
    }
    if (Object.keys(syncUpdates).length > 0) {
      saveLocalEnv(syncUpdates);
      log(
        `📝 تحدّثو ${Object.keys(syncUpdates).join(", ")} في .env.local (باش الزر يبان في الموقع).`,
      );
    }

    // 4. Supabase migration 0044 must exist before the bot can link chats.
    const firstCheck = await checkTable();
    if (firstCheck.state === "ready") {
      log("✅ جدول telegram_links موجود في Supabase.");
    } else if (firstCheck.state === "missing") {
      let state = "missing";
      log();
      log("⚠️  جدول telegram_links ما زال ما تكوّنش في Supabase (migration 0044).");
      for (let attempt = 0; attempt < 5 && state === "missing"; attempt += 1) {
        const url = sqlEditorUrl(firstCheck.ref);
        const sql = existsSync(MIGRATION)
          ? readFileSync(MIGRATION, "utf8")
          : "";
        const copied = sql.length > 0 && copyToClipboard(sql);
        log(`   الملف: ${path.relative(ROOT, MIGRATION)}`);
        log(`   افتح: ${url}`);
        if (copied) log("   ✅ نسختلك الـSQL للـclipboard: اعمل Ctrl+V في SQL Editor ثم Run.");
        if (attempt === 0 && interactive) openPath(url);
        if (!rl) {
          log("   (non-interactive) كمّلنا؛ طبّق الـmigration من بعد باش البوت يخدم.");
          break;
        }
        const answer = await ask(
          "   بعد ما ضغطت Run في Supabase، اضغط Enter هنا (أو اكتب skip للـتخطي): ",
        );
        if (answer.toLowerCase() === "skip") {
          log("   ⚠️  تخطّينا فحص الـmigration — تذكّر تطبيقها.");
          break;
        }
        state = "pending";
        for (let poll = 0; poll < 5; poll += 1) {
          const check = await checkTable();
          if (check.state === "ready") {
            state = "ready";
            log("✅ جدول telegram_links تكوّن في Supabase.");
            break;
          }
          if (check.state === "unknown") {
            state = "unknown";
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 1_500));
        }
        if (state === "pending" || state === "unknown") {
          state = state === "unknown" ? "unknown" : "missing";
          if (state === "unknown") log("   (ما نجمناش نتحققو من Supabase توّة — نكمّلو).");
        }
      }
      if (state === "missing") {
        log("   ⚠️  الـmigration ما تطبّقتش بعد — نكمّلو في نشر البوت، لكن الربط ما يخدمش حتى تطبّقها.");
      }
    } else {
      log("ℹ️  ما نجمناش نتحققو من Supabase (SUPABASE_URL/KEY ناقصين أو خطأ) — نكمّلو.");
    }

    // 5. Push env vars to Vercel Production.
    const baseUrl =
      (envValue("TELEGRAM_WEBHOOK_BASE_URL") || DEFAULT_BASE_URL).replace(/\/+$/, "");
    const vars = [
      { name: "TELEGRAM_BOT_TOKEN", value: token, secret: true },
      { name: "TELEGRAM_WEBHOOK_SECRET", value: webhookSecret, secret: true },
      { name: "TELEGRAM_BOT_USERNAME", value: username, secret: false },
      {
        name: "NEXT_PUBLIC_TELEGRAM_BOT_USERNAME",
        value: username,
        secret: false,
      },
    ];
    for (const key of OPTIONAL_VARS) {
      const value = envValue(key);
      if (value) vars.push({ name: key, value, secret: false });
    }

    log();
    log("➡️  نحقنو المتغيرات في Vercel Production…");
    for (const v of vars) {
      if (DRY_RUN) {
        log(`   [dry-run] ${v.name}=${v.secret ? "***" : v.value}`);
        continue;
      }
      const res = runVercel(
        [
          "env",
          "add",
          v.name,
          "production",
          "--force",
          "--yes",
          ...(v.secret ? ["--sensitive"] : ["--type", "config"]),
        ],
        { input: v.value },
      );
      if (res.status !== 0) {
        throw new Error(
          `فشل حقن ${v.name} في Vercel:\n${tail(res.stderr || res.stdout)}`,
        );
      }
      log(`   ✅ ${v.name}`);
    }

    // 6. Production redeploy (new env vars apply to new deployments only).
    if (!DRY_RUN && !NO_DEPLOY) {
      log();
      log("🚀 نعملو redeploy Production (حوالي 30 ثانية)…");
      const deploy = runVercel(["deploy", "--prod", "--yes"], {
        timeout: 480_000,
      });
      if (deploy.status !== 0) {
        throw new Error(
          `فشل deploy:\n${tail(deploy.stderr || deploy.stdout, 20)}`,
        );
      }
      log("✅ Deployment Production جاهز.");
    } else if (DRY_RUN) {
      log("   [dry-run] supersede deploy");
    }

    // 7. Register the webhook (protected by SAHBI_MCP_SECRET / CRON_SECRET).
    const authSecret =
      envValue("SAHBI_MCP_SECRET") || envValue("CRON_SECRET");
    const setupUrl = `${baseUrl}/api/telegram/setup`;
    const webhookUrl = `${baseUrl}/api/telegram/webhook`;

    if (DRY_RUN) {
      log();
      log(`   [dry-run] POST ${setupUrl}`);
      log(`   [dry-run] المتغيرات جاهزة، والبوت: https://t.me/${username}?start=sahbi`);
      return;
    }

    if (!authSecret) {
      log();
      log("⚠️  ما لقيناش SAHBI_MCP_SECRET في .env.local باش نسجّلو الـwebhook تلقائياً.");
      log("   زيدو في .env.local ثم عاود شغّل السكريبت، أو نفّذ:");
      log(
        `   curl -X POST ${setupUrl} -H "Authorization: Bearer $SAHBI_MCP_SECRET"`,
      );
    } else {
      log();
      log("➡️  نتثبتو الـdeploy استعمل المتغيرات الجديدة…");
      const live = await waitFor(
        setupUrl,
        (status) => status !== 503,
        90_000,
      );
      if (live === null) {
        throw new Error(
          `الـdeploy ما وصلش للـProduction في الوقت المحدد (${setupUrl} ما زال 503).`,
        );
      }

      log("➡️  نسجّلو webhook في Telegram…");
      const res = await fetch(setupUrl, {
        method: "POST",
        headers: { authorization: `Bearer ${authSecret}` },
        cache: "no-store",
      });
      const raw = await res.text();
      let data = null;
      try {
        data = JSON.parse(raw);
      } catch {
        data = null;
      }
      if (!res.ok || !data?.ok) {
        const detail = data?.error || raw.slice(0, 300) || `HTTP ${res.status}`;
        throw new Error(
          res.status === 401
            ? `الـsetup رفض الـBearer (401). SAHBI_MCP_SECRET متاع .env.local ما يطابقش Production. حدّثو في .env.local وعاود شغّل السكريبت.`
            : `فشل تسجيل الwebhook: ${detail}`,
        );
      }

      const info = await fetch(setupUrl, {
        headers: { authorization: `Bearer ${authSecret}` },
        cache: "no-store",
      })
        .then((r) => r.json())
        .catch(() => null);
      const registeredUrl = info?.info?.url ?? data.url ?? webhookUrl;
      const pending =
        typeof info?.info?.pending_update_count === "number"
          ? info.info.pending_update_count
          : null;

      log();
      log("🎉 تمّ كل شيء!");
      log(`   Webhook: ${registeredUrl}`);
      if (pending !== null) log(`   Pending updates: ${pending}`);
      log(`   جرّب توّة: https://t.me/${username}?start=sahbi`);
      log("   اضغط Start، شارك رقمك بالزر، وسقسِ Sahbi — الإجابة تجيك مجاناً على Telegram.");
    }
  } finally {
    rl?.close();
  }
}

main().catch((error) => {
  console.error();
  console.error(
    `❌ ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
