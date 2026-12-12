#!/usr/bin/env node
/**
 * One-off migration: data/discuss/<phone>.md -> Supabase `messages`.
 *
 * The unified brain reads short-term memory from the database only. This
 * script imports what the old local files still hold, WITHOUT duplicating a
 * row that already exists (same second, role and content).
 *
 * Dry-run by default. Pass --apply to write:
 *   node scripts/migrate-discuss-to-supabase.mjs --dir "..\page web Sahbi New\data\discuss"
 *   node scripts/migrate-discuss-to-supabase.mjs --dir "..." --apply
 */

import fs from "node:fs";
import path from "node:path";

import { createClient } from "@supabase/supabase-js";

const args = process.argv.slice(2);
const dirIndex = args.indexOf("--dir");
const dir =
  dirIndex >= 0
    ? args[dirIndex + 1]
    : path.join(process.cwd(), "..", "page web Sahbi New", "data", "discuss");
const apply = args.includes("--apply");

function readEnv() {
  const file = path.join(process.cwd(), ".env.local");
  const raw = fs.readFileSync(file, "utf8");
  const get = (key) => {
    const line = raw.split(/\r?\n/).find((row) => row.startsWith(`${key}=`));
    return line ? line.slice(key.length + 1).trim() : undefined;
  };
  return { url: get("SUPABASE_URL"), key: get("SUPABASE_SERVICE_ROLE_KEY") };
}

const LINE = /^- \[([^\]\s]+)\] (user|assistant): (.*)$/;

async function main() {
  if (!fs.existsSync(dir)) {
    console.error(`Dossier introuvable: ${dir}`);
    process.exit(1);
  }
  const { url, key } = readEnv();
  if (!url || !key) {
    console.error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY manquants dans .env.local");
    process.exit(1);
  }
  const supabase = createClient(url, key, { auth: { persistSession: false } });

  const files = fs.readdirSync(dir).filter((name) => name.endsWith(".md"));
  let totalParsed = 0;
  let totalInserted = 0;
  let totalSkipped = 0;

  for (const name of files) {
    const digits = name.replace(/\.md$/, "").replace(/\D/g, "");
    if (!digits) continue;
    const phone = `+${digits}`;

    const turns = fs
      .readFileSync(path.join(dir, name), "utf8")
      .split(/\r?\n/)
      .map((line) => LINE.exec(line))
      .filter(Boolean)
      .map((match) => ({
        createdAt: new Date(match[1]).toISOString(),
        role: match[2],
        content: match[3].trim(),
      }))
      .filter((turn) => turn.content.length > 0 && !Number.isNaN(Date.parse(turn.createdAt)));

    if (turns.length === 0) continue;

    const { data: userRow, error: userError } = apply
      ? await supabase
          .from("users")
          .upsert({ phone }, { onConflict: "phone" })
          .select("id")
          .maybeSingle()
      : await supabase.from("users").select("id").eq("phone", phone).maybeSingle();
    if (userError) {
      console.error(`${phone}: user lookup failed — ${userError.message}`);
      continue;
    }
    if (!userRow) {
      console.log(`${phone}: ${turns.length} tours (nouvel utilisateur, sera créé)`);
      totalParsed += turns.length;
      if (!apply) {
        totalSkipped += turns.length;
        continue;
      }
    }
    const userId = userRow?.id;
    if (!userId) continue;

    const { data: existing, error: existingError } = await supabase
      .from("messages")
      .select("created_at,role,content")
      .eq("user_id", userId)
      .eq("model", "discuss-migration");
    if (existingError) {
      console.error(`${phone}: existing rows failed — ${existingError.message}`);
      continue;
    }
    const seen = new Set(
      (existing ?? []).map(
        (row) => `${String(row.created_at).slice(0, 19)}|${row.role}|${row.content}`,
      ),
    );

    const fresh = turns.filter(
      (turn) => !seen.has(`${turn.createdAt.slice(0, 19)}|${turn.role}|${turn.content}`),
    );

    totalParsed += turns.length;
    console.log(`${phone}: ${turns.length} tours, ${fresh.length} à importer`);
    if (!apply) {
      totalSkipped += fresh.length;
      continue;
    }

    if (fresh.length > 0) {
      const rows = fresh.map((turn) => ({
        user_id: userId,
        role: turn.role,
        content: turn.content.slice(0, 4000),
        model: "discuss-migration",
        trace_id: "discuss-migration",
        created_at: turn.createdAt,
      }));
      const { error } = await supabase.from("messages").insert(rows);
      if (error) {
        console.error(`${phone}: insert failed — ${error.message}`);
        continue;
      }
      totalInserted += rows.length;
    }
  }

  console.log(
    apply
      ? `Terminé: ${totalParsed} tours lus, ${totalInserted} importés.`
      : `Dry-run: ${totalParsed} tours lus, ${totalSkipped} seraient importés. Relance avec --apply.`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
