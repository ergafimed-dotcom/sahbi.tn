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
WhatsApp (public) -> Meta Cloud API -> /api/whatsapp/webhook -> OpenBot agent
WhatsApp (owner)  -> OpenBot linked device -------------------> OpenBot agent
                                                                  |  MCP tools
                                                                  v
                              Next.js /api/mcp  ->  src/mcp  ->  Supabase
                                          ^
                                          |  browser
                    Website (/compte, /docs, ...) -> /api/account, /api/session
```

The public Meta gateway forwards inbound text to the OpenBot agent and sends
its answer back to the user. The owner's linked-device number stays available
for WhatsApp chats inside OpenBot.

- `src/mcp/` - stateless JSON-RPC MCP server with nine tools:
  `sahbi_get_user_context`, `sahbi_link_account`, `sahbi_log_and_bill`,
  `sahbi_memory_save`, `sahbi_memory_search`, `sahbi_task_create`,
  `sahbi_task_list`, `sahbi_task_complete`, `sahbi_task_snooze`.
- `src/jobs/` - durable reminder jobs, executed by the protected
  `GET /api/jobs/run` tick.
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
