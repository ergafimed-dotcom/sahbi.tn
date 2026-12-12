# Sahbi (sahbi.tn)

Sahbi is a Tunisian AI assistant on WhatsApp. The product is split in two:

- **This repository** - the public website, the account/credit pages and the
  Supabase data layer. It also exposes a small **MCP bridge** (`/api/mcp`) so
  OpenBot agents can read and write a user's Sahbi data without ever holding
  the Supabase service-role key.
- **OpenBot** - the desktop agent runtime that owns the WhatsApp connection
  (linked device) and runs the "Sahbi" agents. It lives outside this repo.

## Stack

- Next.js 16 (App Router) + React 19, TypeScript strict
- Tailwind CSS v4
- Supabase (Postgres, service-role access server-side only)
- Google Gemini (support widget)
- OpenBot desktop + MCP (Model Context Protocol)
- Vitest

## Architecture

```
WhatsApp (public) -> Meta Cloud API -> /api/whatsapp/webhook
                                          |  dedupe (wa_message_id) + 1.5s debounce
                                          |  read receipt + typing
                                          v
                              src/brain  (single Gemini brain)
                                 |  native function calling
                                 |  context: messages + ledger + approvals
                                 v
                     src/mcp/handlers -> Supabase  (+ Composio per user)
                                 |
                                 v
                     action_logs  (every real action, read back next turn)

WhatsApp (owner)  -> OpenBot linked device -> OpenBot agent (separate, optional)
Background        -> scheduled_jobs -> GET /api/jobs/run (cron tick)
```

The public Meta gateway answers through ONE brain: a single Gemini
conversation per user with native function calling. Tools run in-process with
the identity resolved server-side from the phone; the model never receives it.
Short-term memory is the Supabase `messages` table (last 30 kept), durable
memory is preferences/commitments/people, and every executed action is written
to `action_logs` and injected into the next turn. Sensitive external actions
are parked in `action_approvals` until the user confirms explicitly. There is
no local `data/discuss` file and no shared-agent context wipe on this path.

- `src/brain/` - the unified brain loop (`runBrainTurn`) and its internal tool
  registry (`executeBrainTool`, sensitive-tool approvals, action ledger).
- `src/lib/context/` - the context builder (messages, preferences, tasks,
  actions, approvals) and its Supabase store.
- `src/lib/actions/ledger.ts` - deterministic `action_logs` writer/reader.
- `src/mcp/` - stateless JSON-RPC MCP server with eighteen tools:
  `sahbi_get_user_context`, `sahbi_link_account`, `sahbi_log_and_bill`,
  `sahbi_memory_save`, `sahbi_memory_search`, `sahbi_task_create`,
  `sahbi_task_list`, `sahbi_task_complete`, `sahbi_task_snooze`,
  `sahbi_app_connect`, `sahbi_app_list_tools`, `sahbi_app_execute`,
  `sahbi_web_search`, `sahbi_web_extract`, `sahbi_app_status`,
  `sahbi_page_publish`, `sahbi_dashboard_link`, `sahbi_read_image`.
- `src/jobs/` - durable reminder jobs, background tasks and the message
  retention sweep, executed by the protected `GET /api/jobs/run` tick.
- `src/memory/` - Supabase repositories for conversations, people,
  commitments, preferences and approvals.
- `src/lib/supabase/` - service-role client and the account/credit RPCs.
- `src/app/(site)/` - the public site and `/compte` account dashboard.
- `src/app/api/` - account, session, QR/ref and MCP endpoints.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the data flow and the
migration plan.

## Local setup

Requirements: Node.js 22.18+ and a Supabase project.

```bash
npm install
cp .env.example .env.local   # fill in the values
npm run dev                 # http://localhost:3000
```

### Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | yes | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Server-only key (bypasses RLS) |
| `GEMINI_API_KEY` | yes | Support widget replies |
| `SAHBI_MCP_SECRET` | strongly recommended | Bearer secret for `/api/mcp` |
| `OPENBOT_LOCAL_URL` / `OPENBOT_LOCAL_TOKEN` | optional | OpenBot automation API (Local scripts) |
| `OPENBOT_AGENT_ID` | optional | Agent that answers the public gateway |
| `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | optional | Public Meta Cloud API gateway |
| `NEXT_PUBLIC_*` | optional | Public site copy and links |

Never prefix a secret with `NEXT_PUBLIC_`.

### Supabase

Apply the migrations in `supabase/migrations/` in order (SQL editor or
`supabase db push`). `0006_openbot_bridge.sql` adds the OpenBot identity,
idempotency and billing RPCs, `0007_referral_host_and_identity_rewards.sql`
adds the referral/identity rewards, and
`0008_qualified_referrals_and_whatsapp_identity.sql` makes the host reward
pending until the referred WhatsApp identity is verified. They should be
reviewed before running.

## The MCP bridge

`POST /api/mcp` speaks JSON-RPC 2.0 (MCP Streamable HTTP, stateless).

```bash
curl -s http://localhost:3000/api/mcp \
  -H "Authorization: Bearer $SAHBI_MCP_SECRET" \
  -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Register it in OpenBot as an HTTP MCP server. The tools refuse to serve when
`SAHBI_MCP_SECRET` is missing, and every request is authenticated with a
constant-time Bearer check.

### OpenBot automation API (optional)

OpenBot can also call into its own agents when **Local scripts** is enabled
(OpenBot -> Agent -> Permissions). The connection files live in
`%APPDATA%\OpenBot\automation` (`url`, `token`) and the documented endpoints are
`/v1/agents`, `/v1/agents/{id}/messages`, `/v1/agents/{id}/deliveries/{id}`,
`/v1/agents/{id}/pending`, `/v1/agents/{id}/context/clear` and
`/v1/agents/{id}/settings`.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server |
| `npm run build` | Production build |
| `npm run start` | Serve the build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Vitest once |
| `npm run check:env` | Env + Supabase/RPC preflight |
| `npm run check:openbot` | Lists OpenBot agents (add `-- --send` for one test message) |

## Security notes

- The Supabase service-role key stays on the server. Agents reach data only
  through the authenticated MCP tools.
- RLS stays enabled on every table; the server uses the service role on purpose.
- `/api/mcp` uses a constant-time Bearer comparison.
- Conversation content is not logged; phone numbers are masked.
- Short refs (`/api/ref/[ref]`) and session codes are bearer secrets - add rate
  limiting before exposing them publicly.
