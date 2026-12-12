> **CONFIDENTIEL | Usage interne uniquement.** Ne pas publier.

# Launch checklist - sahbi.tn

Use this before pointing the domain at production.

## 1. Domain and hosting

- [ ] `sahbi.tn` DNS points to the host (Vercel project or server).
- [ ] HTTPS certificate is active; HTTP redirects to HTTPS.
- [ ] `NEXT_PUBLIC_SITE_URL=https://sahbi.tn`.
- [ ] `NEXT_PUBLIC_WHATSAPP_NUMBER` is the real business number.
- [ ] `vercel.json` has no cron (the scheduler moved to OpenBot).

## 2. Environment

Server-only (never `NEXT_PUBLIC_`):

- [ ] `SUPABASE_URL`
- [ ] `SUPABASE_SERVICE_ROLE_KEY` (rotate if it was ever shared or pasted)
- [ ] `GEMINI_API_KEY` (rotate if shared)
- [ ] `SAHBI_MCP_SECRET` (fresh 32-byte random value per environment)
- [ ] `OPENBOT_LOCAL_URL` / `OPENBOT_LOCAL_TOKEN` / `OPENBOT_AGENT_ID`
- [ ] `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`,
      `WHATSAPP_PHONE_NUMBER_ID` (public Meta gateway)

Public:

- [ ] `NEXT_PUBLIC_WHATSAPP_NUMBER`
- [ ] `NEXT_PUBLIC_OPENING_MESSAGE`
- [ ] `NEXT_PUBLIC_TELEGRAM_URL`, `NEXT_PUBLIC_SIGNAL_URL`, `NEXT_PUBLIC_ELEMENT_URL` (or empty)
- [ ] `NEXT_PUBLIC_SITE_URL`

Run `npm run check:env` and expect `[ok] preflight passed`.

## 3. Supabase

- [ ] `0001` to `0008` applied (0006-0008 are already applied on
      `<project-ref>`; re-running is idempotent).
- [ ] `account_identities`, `inbound_events`, `referral_rewards` (with
      `status`), `account_linked_identities`, `link_whatsapp_to_account`,
      `consume_openbot_usage`, `link_account_identity` and
      `open_whatsapp_account` exist.
- [ ] RLS is enabled on every table; no anon policies.
- [ ] Service-role key is not exposed in any client bundle.
- [ ] A database backup/snapshot exists before launch.

## 4. OpenBot

- [ ] WhatsApp linked-device connection is enabled for the Sahbi agent.
- [ ] MCP HTTP server registered: `https://sahbi.tn/api/mcp` with
      `Authorization: Bearer <SAHBI_MCP_SECRET>`.
- [ ] The agent can list and call the five `sahbi_*` tools.
- [ ] System instructions include the CONNECT/linking and billing rules.
- [ ] Sub-agents have only the tools they need.
- [ ] Optional: *Local scripts* enabled only if the automation API is needed.

## 5. Security

- [ ] `git grep` finds no real key in tracked files:
      `git grep -nE "eyJ[A-Za-z0-9_-]{20,}|AQ\\.[A-Za-z0-9_-]{20,}|service_role"`
      (matches in `.env.example` are placeholders only).
- [ ] `.env.local` is untracked: `git check-ignore -v .env.local`.
- [ ] `/api/mcp` returns 401 without the Bearer secret.
- [ ] Rate limits are active on `/api/ref`, `/r`, `/api/account`,
      `/api/session`, `/api/support`.
- [ ] For multi-instance hosting, replace the in-memory rate limiter with a
      shared store (Redis or a Supabase table).
- [ ] CONNECT codes and short refs are treated as passwords in support copy.

## 6. Verification

- [ ] `npm run typecheck`
- [ ] `npm run lint`
- [ ] `npm test`
- [ ] `npm run build`
- [ ] MCP smoke test:
      `curl -s https://sahbi.tn/api/mcp -H "Authorization: Bearer $SAHBI_MCP_SECRET" -H "content-type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`
- [ ] `npm run check:openbot` lists the agent (and `-- --send` answers OK).
- [ ] `/api/jobs/run` is reachable with the Bearer secret and a cron/routine
      calls it every few minutes for reminders.
- [ ] Meta callback `https://sahbi.tn/api/whatsapp/webhook` is verified and
      subscribed to `messages`; a real inbound message round-trips.
- [ ] `npm run test:e2e:openbot -- --yes` (18 checks: bridge, +35 WhatsApp and
      identity, pending -> qualified +75, duplicates; it deletes its test accounts).
- [ ] Live WhatsApp test following `docs/FIELD_TEST.md` (3 cases: link +35,
      memory/billing, qualified referral +75), with cleanup.
- [ ] `/compte` shows the linked WhatsApp identity and the updated credits.

## 7. Operations

- [ ] Rollback point: current git commit tagged (`git tag launch-<date>`).
- [ ] Logs are accessible; no message contents or secrets are logged.
- [ ] Error monitoring/alerting is configured.
- [ ] Credit top-up and support escalation paths are written down.
- [ ] A plan exists for rotating the service-role, Gemini and MCP secrets.

