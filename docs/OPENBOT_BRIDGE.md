> **CONFIDENTIEL | Usage interne uniquement.** Ne pas publier.

# OpenBot MCP bridge - operations guide

How Sahbi's website/Supabase stack exposes its **MCP bridge** (`/api/mcp`) to
external OpenBot agents, and how to add MCP tools without breaking the
contract.

The public WhatsApp channel does **not** use OpenBot: `/api/whatsapp/webhook`
answers through the in-process brain (`src/brain/`). OpenBot is only an
optional external MCP client here.

## 1. What is connected

```
External OpenBot agent --MCP HTTP--> /api/mcp --> Supabase (+ Sahbi tools)
Public WhatsApp user  --Meta Cloud API--> /api/whatsapp/webhook --> in-process brain --> Supabase
```

- **MCP bridge**: `POST http://localhost:3000/api/mcp` (LAN:
  `http://192.168.1.132:3000/api/mcp`).
  - Production endpoint: `https://sahbi-tn.vercel.app/api/mcp`.
  - `https://sahbi.tn/api/mcp` serves the static site and does **not** reach
    the API route.
  - Stateless JSON-RPC 2.0 (MCP Streamable HTTP).
- **Auth**: `Authorization: Bearer <SAHBI_MCP_SECRET>` (constant-time check).
  `x-sahbi-mcp-secret` is accepted too.
- There is no OpenBot automation API, no local OpenBot folder and no
  `OPENBOT_*` environment variable in this repository.

## 2. Register the MCP server in OpenBot

1. Open OpenBot and select the agent that should use Sahbi tools.
2. Agent settings -> **MCP / Tools** -> add an **HTTP** server.
3. URL: `http://localhost:3000/api/mcp` (production:
   `https://sahbi-tn.vercel.app/api/mcp`).
4. Header: `Authorization: Bearer <SAHBI_MCP_SECRET>` (value in `.env.local`
   locally, or in Vercel environment variables for production).
5. Save, then list the tools (`tools/list`) or ask the agent something simple
   to confirm the **21** `sahbi_*` tools appear.

If the agent runs on another machine, use the host's LAN address and make sure
port 3000 is reachable.

## 3. System instructions (template)

Adapt this to each agent:

> You are connected to Sahbi's MCP server. Resolve the user's Sahbi account
> with `sahbi_get_user_context` (or link it with `sahbi_link_account` when a
> CONNECT code or ref is provided). Save durable facts with
> `sahbi_memory_save`. Bill each billed turn with `sahbi_log_and_bill`
> (pass `messageId` and `tokens`). Use the task/recurring/page/app tools for
> their respective jobs. Never invent account data: report what the tools
> returned. Never ask for another user's phone or CONNECT code.

## 4. MCP tools (21)

| Tool | Main arguments | Notes |
| --- | --- | --- |
| `sahbi_get_user_context` | `phone?`, `code?` | Masks session codes; adds plan, preferences, commitments and recent messages when `phone` is given |
| `sahbi_link_account` | `phone`, `codeOrRef?`, `referral?` | With a code/ref uses `link_whatsapp_to_account`; without one creates/reuses the account with `open_whatsapp_account`. The verified WhatsApp identity grants +35 and qualifies the host referral |
| `sahbi_log_and_bill` | `phone`, `tokens`, `messageId?`, `agentName?`, `subAgent?`, `label?`, `content?` | Idempotent on `messageId`; stores the turn and charges credits |
| `sahbi_memory_save` | `phone`, `kind`, `agentName?` | `kind`: `preference`, `person`, `commitment` |
| `sahbi_memory_search` | `phone`, `query?`, `kind?`, `limit?` | `kind`: `all`, `people`, `commitments`, `preferences`, `messages` |
| `sahbi_task_create` | `phone`, `title`, `dueAt?`, `remind?`, `recurrence?` | Creates a task/reminder; `dueAt` queues a reminder job |
| `sahbi_recurring_list` | `phone` | Lists active recurring reminders/routines |
| `sahbi_recurring_cancel` | `phone`, `recurrenceId?`, `query?`, `all?` | Cancels one or all recurring reminders |
| `sahbi_task_list` | `phone`, `status?`, `limit?` | Lists tasks |
| `sahbi_task_complete` | `phone`, `taskId` | Completes a task and cancels its pending reminder |
| `sahbi_task_snooze` | `phone`, `taskId`, `until` | Snoozes a task and moves its reminder |
| `sahbi_app_connect` | `phone`, `toolkit` | Connect Link for the user's own external app account |
| `sahbi_app_list_tools` | `phone`, `toolkit?`, `query?` | Lists the user's available Composio tools |
| `sahbi_app_execute` | `phone`, `toolSlug`, `arguments?`, `confirm?` | Read-only tools run immediately; writes require explicit confirmation |
| `sahbi_app_status` | `phone`, `provider?`, `confirm?` | Lists the user's linked external apps |
| `sahbi_web_search` | `phone`, `query`, `limit?`, `topic?` | Exa primary, Tavily fallback (server keys) |
| `sahbi_web_extract` | `phone`, `urls` / `url?` | Reads the text of up to 5 web pages |
| `sahbi_page_publish` | `phone`, `title`, `content?`, `html?` | Publishes a branded page on `my.sahbi.tn/cloud/...` |
| `sahbi_dashboard_link` | `phone` | Regenerates the user's private dashboard page |
| `sahbi_page_list` | `phone` | Lists the user's published web pages only |
| `sahbi_page_delete` | `phone`, `slug?`, `all?` | Deletes published web pages only (never reminders) |

### Sub-agent conventions

- Pass `agentName` (or its alias `subAgent`) to `sahbi_log_and_bill` and
  `sahbi_memory_save`. It is stored in the message label, the commitment
  `source_context` (`mcp:openbot:<agent>`) or the person's notes
  (`[agent] ...`).
- One agent = one responsibility (reminders, mail, browser, workflows...).
  Give each sub-agent only the MCP tools it needs.
- Never let an agent pass another user's phone or account code. The phone is
  the caller identity; tools never accept a `user_id`.

## 5. Adding a new MCP tool

1. Add the JSON schema and handler in `src/mcp/tools.ts` and register it in
   `HANDLERS` + `TOOL_DEFINITIONS`.
2. Reuse `resolveAccount`, `requirePhone` and `optionalText` from
   `src/mcp/data.ts`; never trust raw arguments.
3. Return `{ content: [{ type: "text", text }] }`; use `isError: true` for user
   errors instead of throwing to the transport.
4. Add a protocol test in `src/mcp/__tests__/server.test.ts` and run
   `npm run typecheck && npm run lint && npm test`.
5. Do not change the auth scheme or the JSON-RPC envelope.

## 6. Adding a sub-agent in OpenBot

1. Create the agent in OpenBot (it can inherit the default provider/model).
2. Give it a short description and system instructions scoped to its job.
3. Attach the MCP server (or a subset of tools, if OpenBot supports per-tool
   selection).
4. Send a test message and verify that `sahbi_log_and_bill` receives that
   `agentName`.

## 7. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `401 Unauthorized` | Wrong/missing Bearer secret |
| `503 SAHBI_MCP_SECRET is not configured` | Add it to `.env.local` (or Vercel) and restart/redeploy |
| `account_identities indisponible` | Apply `0006`-`0008` migrations |
| `Ce numéro n'est lié à aucun compte` | No account for this phone yet: call `sahbi_link_account` without a code (creates one), or send a CONNECT/ref |
| `429` on the website APIs | Rate limit (10-20 requests/minute per IP) |
| Agent does not see the tools | MCP server not attached, wrong URL (use `sahbi-tn.vercel.app` in production), or agent needs a restart |
| Tools appear but every call fails | `SAHBI_MCP_SECRET` in the client header differs from the server environment |

## 8. Security rules

- The service-role key never goes to OpenBot or the browser.
- Do not log CONNECT codes, MCP secrets or full phone numbers.
- Keep `/api/mcp` behind HTTPS in production.
- Rotate `SAHBI_MCP_SECRET` if it was shared outside the machine.

## 9. Message formats (one code per message)

| Context | Message | Never |
| --- | --- | --- |
| Session / writing to Sahbi | `Ahla ya Sahbi ! ref IF654C` or `... hetha code mte3i CONNECT:...` | both ref and CONNECT |
| Sharing your invitation | `Ahla ya Sahbi ! invite: SAHBI-ABC123` | ref + invite |
| Invitee on the website | The invitation is applied server-side when the session is created; the WhatsApp message only carries the session ref | sending the invitation twice |

The website builds these with `buildSessionMessage` (`src/lib/connect.ts`).

## 10. Reminder jobs

Tasks created with `sahbi_task_create` + `dueAt` (and recurring reminders)
insert `scheduled_jobs` rows. A protected tick executes them:

```bash
curl -H "Authorization: Bearer $SAHBI_MCP_SECRET" https://sahbi-tn.vercel.app/api/jobs/run
```

Vercel cron (`vercel.json`, every 5 minutes) and manual calls both work. The
tick claims due jobs atomically, sends the WhatsApp reminder to the user's
number, and marks each job `done` or `failed` (with `last_error`).

## 11. Live bridge check

The live billing/identity smoke test is `scripts/e2e-bridge.mjs`:

```bash
npm run test:e2e:bridge -- --yes
```

It creates temporary accounts, checks the bridge and billing, then deletes its
test data. It is safe to run against a non-production Supabase project only.
