> **CONFIDENTIEL | Usage interne uniquement.** Ne pas publier.

# Architecture - Sahbi (sahbi.tn)

Sahbi is a WhatsApp assistant. The runtime is split between **OpenBot**
(WhatsApp connection + agent brain) and **this Next.js application**
(website, accounts, credits, Supabase access through MCP).

## Principles

1. **OpenBot owns the channel.** WhatsApp is a linked-device session inside
   OpenBot. This repo no longer talks to Meta Cloud API.
2. **Agents never hold the service-role key.** Every agent action on user data
   goes through the authenticated MCP bridge (`/api/mcp`).
3. **Supabase is the source of truth** for accounts, credits, conversation
   history, people, commitments, preferences and approvals.
4. **One message id, one effect.** Billing is idempotent on the inbound message
   id (see `0006_openbot_bridge.sql`).
5. **Server-only secrets.** `SUPABASE_SERVICE_ROLE_KEY`, `SAHBI_MCP_SECRET` and
   provider tokens never reach the browser.

## Components

| Component | Location | Responsibility |
| --- | --- | --- |
| Website | `src/app/(site)/`, `src/components/` | Landing, docs, contact, legal pages, `/compte` dashboard |
| Account API | `src/app/api/{account,session,qr,ref,r}` | Open a CONNECT session, read credits, QR/ref claims |
| Public WhatsApp gateway | `src/whatsapp/`, `src/app/api/whatsapp/webhook/` | Meta signature/parse/send, idempotency, forward to the OpenBot agent |
| OpenBot client | `src/lib/openbot/client.ts` | Local automation API (`/v1/agents/{id}/messages` + delivery polling) |
| MCP bridge | `src/mcp/`, `src/app/api/mcp/` | Nine Supabase-backed tools for OpenBot agents (account, memory, tasks) |
| Job runner | `src/jobs/`, `src/app/api/jobs/run/` | Claims due reminders and sends them through the WhatsApp gateway |
| Memory layer | `src/memory/` | Supabase repositories + approval lifecycle |
| Supabase helpers | `src/lib/supabase/` | Service-role client, account RPCs, usage RPC |
| Support | `src/app/api/support/` | Gemini-backed support widget |

## Data flow

### WhatsApp conversation

```
WhatsApp user
   |  linked-device message
   v
OpenBot "Sahbi de FX" agent (sub-agents, routines, skills)
   |  MCP tools/call  (Authorization: Bearer SAHBI_MCP_SECRET)
   v
Next.js POST /api/mcp  ->  src/mcp/server.ts
   |  sahbi_get_user_context / sahbi_link_account / sahbi_log_and_bill
   |  sahbi_memory_save / sahbi_memory_search
   v
Supabase (service role, server side only)
   |  accounts, account_codes, credit_entries, messages,
   |  account_identities, inbound_events, people, commitments, preferences
   v
Tool result (JSON) back to the OpenBot agent -> WhatsApp reply
```

### Public WhatsApp gateway (Meta Cloud API)

```
WhatsApp user -> Meta Cloud API
   -> POST /api/whatsapp/webhook
      signature check -> parse text -> inbound_events claim (message id)
      -> OpenBot Local API POST /v1/agents/{id}/messages
      -> poll GET /v1/agents/{id}/deliveries/{deliveryId}
      -> Meta Graph API reply to the user
```

The OpenBot agent calls the Sahbi MCP tools for account, credits and memory.
If the Meta variables are missing, the route answers 503; if the OpenBot
variables are missing, forwarding is disabled.

### Website account

```
Browser /compte
   |  CONNECT code
   v
/api/session or /api/account  ->  Supabase RPCs
   |  open_account_session, account_summary, add_account_code,
   |  get_account_referral, record_token_usage
   v
Account + credits + history rendered in the dashboard
```

### QR / short ref

```
QR -> /r/<ref> -> claim_short_code -> redirect to WhatsApp ("ref IF654C")
WhatsApp -> agent -> sahbi_link_account -> account_identities(phone -> account)
```

## MCP tools

| Tool | Input | Effect |
| --- | --- | --- |
| `sahbi_get_user_context` | `phone?`, `code?` | Masked account, credits, preferences, open commitments, recent messages |
| `sahbi_link_account` | `phone`, `codeOrRef?`, `referral?` | Links the WhatsApp number to a code/ref, or creates/reuses its account (`open_whatsapp_account`) |
| `sahbi_log_and_bill` | `phone`, `tokens`, `messageId?` | Stores the turn idempotently and charges credits |
| `sahbi_memory_save` | `phone`, `kind` | Saves a preference, person or commitment |
| `sahbi_memory_search` | `phone`, `query?`, `kind?` | Searches people, commitments, preferences, messages |

Protocol methods: `initialize`, `notifications/initialized`, `ping`,
`tools/list`, `tools/call`. The server is stateless (no session id).

## Identity and billing

There are two historical models in the database:

- `users` + `daily_usage`: the old WhatsApp agent quota (no longer used by
  this repo).
- `accounts` + `account_codes` + `credit_entries`: the website credit model.

`0006_openbot_bridge.sql` links them: `account_identities` maps a WhatsApp
phone to an account, `inbound_events` claims a message id, and
`consume_openbot_usage` charges `record_token_usage` exactly once per message.

`0007_referral_host_and_identity_rewards.sql` adds the two automatic rewards:
`referral_rewards` (unique host/referred pair) and
`account_linked_identities` (unique account/provider, +35 through
`link_account_identity`). `0008_qualified_referrals_and_whatsapp_identity.sql`
makes the host reward `pending` until the referred account verifies its real
WhatsApp number; the +35 is granted on that verified WhatsApp identity.
No reward is granted by a UI button, and no message carries two codes.

## Supabase schema

| Migration | Contents |
| --- | --- |
| `0001_init.sql` | `users`, `messages`, `daily_usage`, `increment_daily_usage` |
| `0002_memory_scheduler.sql` | `trace_id`, `people`, `commitments`, `preferences`, `action_approvals`, `scheduled_jobs` |
| `0003_accounts_credits.sql` | `accounts`, `account_codes`, `credit_entries`, account RPCs |
| `0004_short_session_refs.sql` | 6-character short refs |
| `0005_short_code_claims.sql` | QR claim tracking |
| `0006_openbot_bridge.sql` | `account_identities`, `inbound_events`, link/billing RPCs |
| `0007_referral_host_and_identity_rewards.sql` | host referral ledger (+75), linked identities (+35), `link_account_identity` |
| `0008_qualified_referrals_and_whatsapp_identity.sql` | referral `pending -> qualified`, WhatsApp-verified +35, `open_whatsapp_account` |

All tables have RLS enabled with no policies: only the service role (server)
can read or write.

## Removed legacy stack

The Meta Cloud API webhook, the in-memory gateway queue, the rule-based agent
orchestrator/planner/tools, the old scheduler and the broken `/sandbox` console
were removed. Git history keeps them (`93a056b` is the pre-cleanup snapshot).

## Known gaps

- The public Meta gateway is implemented but has no real Meta credentials yet
  (`WHATSAPP_*` are empty), so it cannot be tested live.
- The OpenBot MCP server is registered in the desktop app, but the agent's
  system instructions still need the owner to paste them.
- `/api/ref/[ref]`, `/api/account`, `/api/session` and `/api/support` use an
  in-memory rate limiter; use a shared store when running several instances.
- Media messages (audio/image/document) are handled by OpenBot, not by this
  repo; the Supabase tools store text only.

