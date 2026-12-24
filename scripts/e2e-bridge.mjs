#!/usr/bin/env node
/**
 * Live integration test for the Sahbi bridge (identity, linking and billing).
 *
 * Creates its own host and referred accounts, then deletes them:
 *  - WhatsApp link (+35) and billing idempotency
 *  - identity link (+35 once per provider)
 *  - host referral pending -> qualified (+75) after WhatsApp verification
 *
 * Writes to the project in .env.local, so it refuses to run without --yes:
 *   npm run test:e2e:bridge -- --yes
 */

import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";

if (!process.argv.includes("--yes")) {
  console.error("Refusing to write to the live database without --yes.");
  console.error("Run: npm run test:e2e:bridge -- --yes");
  process.exit(2);
}

process.loadEnvFile(".env.local");

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing in .env.local.");
  process.exit(2);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });
const hostPhone = "+21620000000";
const referredPhone = "+21620000001";
const hostCode = `CONNECT:${randomUUID().replace(/-/g, "")}`;
const referredCode = `CONNECT:${randomUUID().replace(/-/g, "")}`;
const messageId = `openbot-e2e-${Date.now()}`;
const identityProvider = "e2e";
const identityIdentifier = `e2e-${Date.now()}@example.com`;
const checks = [];

function check(name, condition) {
  checks.push({ name, ok: Boolean(condition) });
  console.log(`${condition ? "ok" : "FAIL"} - ${name}`);
  if (!condition) throw new Error(name);
}

async function accountById(accountId) {
  const { data, error } = await supabase
    .from("accounts")
    .select("credits, tokens_used, messages, referral_code")
    .eq("id", accountId)
    .single();
  if (error) throw new Error(error.message);
  return data;
}

async function accountIdForCode(code) {
  const { data, error } = await supabase
    .from("account_codes")
    .select("account_id")
    .eq("code", code)
    .single();
  if (error) throw new Error(error.message);
  return data.account_id;
}

const opened = await supabase.rpc("open_account_session", {
  p_code: hostCode,
  p_referral: null,
});
if (opened.error) throw new Error(opened.error.message);

const hostId = await accountIdForCode(hostCode);
const host = await accountById(hostId);
let referredAccountId = null;
console.log(`Host test account ${hostId.slice(0, 8)}… (credits ${host.credits})`);

try {
  // 1. WhatsApp identity: +35 then billing idempotency.
  const link = await supabase.rpc("link_whatsapp_to_account", {
    p_phone: hostPhone,
    p_connect_code_or_ref: hostCode,
    p_referral: null,
  });
  if (link.error) throw new Error(link.error.message);
  check("whatsapp link succeeds", link.data?.linked === true);
  check("whatsapp link grants +35", (await accountById(hostId)).credits === host.credits + 35);

  const charge = await supabase.rpc("consume_openbot_usage", {
    p_phone: hostPhone,
    p_tokens: 1000,
    p_model: "e2e-model",
    p_agent_name: "e2e",
    p_message_id: messageId,
  });
  if (charge.error) throw new Error(charge.error.message);
  check("usage is charged", charge.data?.charged === true);
  check("credits decrease by one", charge.data?.credits === host.credits + 34);

  const duplicate = await supabase.rpc("consume_openbot_usage", {
    p_phone: hostPhone,
    p_tokens: 1000,
    p_model: "e2e-model",
    p_agent_name: "e2e",
    p_message_id: messageId,
  });
  if (duplicate.error) throw new Error(duplicate.error.message);
  check("same message id is rejected", duplicate.data?.duplicate === true);

  const { count: eventCount } = await supabase
    .from("inbound_events")
    .select("*", { head: true, count: "exact" })
    .eq("message_id", messageId);
  const { count: messageCount } = await supabase
    .from("messages")
    .select("*", { head: true, count: "exact" })
    .eq("wa_message_id", messageId);
  check("one inbound event row", eventCount === 1);
  check("one message row", messageCount === 1);

  // 2. A second provider: +35 once.
  const identity = await supabase.rpc("link_account_identity", {
    p_code: hostCode,
    p_provider: identityProvider,
    p_identifier: identityIdentifier,
  });
  if (identity.error) throw new Error(identity.error.message);
  check("identity is linked", identity.data?.linked === true);
  check("identity grants +35", identity.data?.credits === host.credits + 69);

  const identityAgain = await supabase.rpc("link_account_identity", {
    p_code: hostCode,
    p_provider: identityProvider,
    p_identifier: identityIdentifier,
  });
  if (identityAgain.error) throw new Error(identityAgain.error.message);
  check("same provider is not rewarded twice", identityAgain.data?.alreadyLinked === true);
  check("second identity call keeps the balance", identityAgain.data?.credits === host.credits + 69);

  // 3. Host referral: pending, then +75 after the referred WhatsApp is verified.
  const creditsBeforeReferral = (await accountById(hostId)).credits;
  const referred = await supabase.rpc("open_account_session", {
    p_code: referredCode,
    p_referral: host.referral_code,
  });
  if (referred.error) throw new Error(referred.error.message);
  referredAccountId = await accountIdForCode(referredCode);
  check("referred account created", Boolean(referredAccountId));
  check(
    "referral stays pending (no immediate credit)",
    (await accountById(hostId)).credits === creditsBeforeReferral,
  );

  const { data: pendingRow } = await supabase
    .from("referral_rewards")
    .select("status")
    .eq("host_account_id", hostId)
    .eq("referred_account_id", referredAccountId)
    .single();
  check("referral row is pending", pendingRow?.status === "pending");

  const referredLink = await supabase.rpc("link_whatsapp_to_account", {
    p_phone: referredPhone,
    p_connect_code_or_ref: referredCode,
    p_referral: null,
  });
  if (referredLink.error) throw new Error(referredLink.error.message);
  check("referred whatsapp is verified", referredLink.data?.linked === true);
  check(
    "host receives +75 after verification",
    (await accountById(hostId)).credits === creditsBeforeReferral + 75,
  );

  const { data: qualifiedRow } = await supabase
    .from("referral_rewards")
    .select("status")
    .eq("host_account_id", hostId)
    .eq("referred_account_id", referredAccountId)
    .single();
  check("referral row is qualified", qualifiedRow?.status === "qualified");

  await supabase.rpc("link_whatsapp_to_account", {
    p_phone: referredPhone,
    p_connect_code_or_ref: referredCode,
    p_referral: null,
  });
  check(
    "second verification does not double-pay",
    (await accountById(hostId)).credits === creditsBeforeReferral + 75,
  );
} finally {
  await supabase.from("inbound_events").delete().eq("message_id", messageId);
  await supabase.from("messages").delete().eq("wa_message_id", messageId);
  for (const phone of [hostPhone, referredPhone]) {
    await supabase.from("account_identities").delete().eq("phone", phone);
    await supabase.from("users").delete().eq("phone", phone);
  }
  if (referredAccountId) await supabase.from("accounts").delete().eq("id", referredAccountId);
  await supabase.from("accounts").delete().eq("id", hostId);
  console.log("cleanup: test accounts removed");
}

console.log(`\n${checks.length} checks passed.`);
