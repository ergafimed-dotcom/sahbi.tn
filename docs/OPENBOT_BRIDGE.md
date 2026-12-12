> **CONFIDENTIEL | Usage interne uniquement.** Ne pas publier.

# OpenBot bridge - operations guide

How Sahbi's website/Supabase stack connects to OpenBot agents, and how to add
sub-agents or MCP tools without breaking the contract.

## 1. What is connected

```
OpenBot agent (WhatsApp) --MCP HTTP--> /api/mcp --> Supabase
OpenBot app (optional)    <--Local scripts API-- website / scripts
Meta Cloud API           --webhook-----> /api/whatsapp/webhook --> OpenBot agent
```

- **MCP bridge**: `POST http://localhost:3000/api/mcp` (LAN:
  `http://192.168.1.132:3000/api/mcp`, production: `https://sahbi.tn/api/mcp`).
  Stateless JSON-RPC 2.0.
- **Auth**: `Authorization: Bearer <SAHBI_MCP_SECRET>` (constant-time check).
  `x-sahbi-mcp-secret` is accepted too.
- **OpenBot automation API** (optional): only when *Local scripts* is enabled
  in `OpenBot -> Agent -> Permissions`. Connection files:
  `%APPDATA%\OpenBot\automation\url` and `token`.

## 2. Register the MCP server in OpenBot

1. Open OpenBot and select the agent (currently **Sahbi de FX**).
2. Agent settings -> **MCP / Tools** -> add an **HTTP** server.
3. URL: `http://localhost:3000/api/mcp` (production: `https://sahbi.tn/api/mcp`)
4. Header: `Authorization: Bearer <SAHBI_MCP_SECRET>` (value in `.env.local`).
5. Save, then ask the agent something simple to confirm the nine tools appear.

If the agent runs on another machine, use the host's LAN address and make sure
port 3000 is reachable.

## 3. System instructions (template)

Paste into the agent's instructions:

> أنت صاحبي، مساعد تونسي ودود. في بداية المحادثة استدع
> sahbi_get_user_context برقم المرسل. إذا أرسل المستخدم كود CONNECT أو ref،
> استدع sahbi_link_account فوراً ورحب به. احفظ التفضيلات والتذكيرات عبر
> sahbi_memory_save. بعد كل رد سجّل الاستهلاك عبر sahbi_log_and_bill
> (messageId وtokens). لا تكشف الأكواد الكاملة أو الأسرار. إذا لم يكن الرقم
> مرتبطاً، اطلب كود CONNECT. تحدث بالدارجة التونسية وافهم الفرنسية والعربية.

## 4. MCP tools

| Tool | Main arguments | Notes |
| --- | --- | --- |
| `sahbi_get_user_context` | `phone?`, `code?` | Masks session codes; adds preferences/commitments/messages when `phone` is given |
| `sahbi_link_account` | `phone`, `codeOrRef?`, `referral?` | With a code/ref uses `link_whatsapp_to_account`; without one creates/reuses the account with `open_whatsapp_account`. The verified WhatsApp identity grants +35 and qualifies the host referral. |
| `sahbi_log_and_bill` | `phone`, `tokens`, `messageId?`, `agentName?` | Idempotent on `messageId`; charges credits |
| `sahbi_memory_save` | `phone`, `kind`, `agentName?` | `kind`: `preference`, `person`, `commitment` |
| `sahbi_memory_search` | `phone`, `query?`, `kind?`, `limit?` | `kind`: `all`, `people`, `commitments`, `preferences`, `messages` |
| `sahbi_task_create` | `phone`, `title`, `dueAt?`, `remind?` | Creates a task and queues a reminder job when `dueAt` is set |
| `sahbi_task_list` | `phone`, `status?`, `limit?` | Lists tasks |
| `sahbi_task_complete` | `phone`, `taskId` | Completes a task and cancels its pending reminder |
| `sahbi_task_snooze` | `phone`, `taskId`, `until` | Snoozes a task and moves its reminder |

### Sub-agent conventions

- Pass `agentName` (or its alias `subAgent`) to `sahbi_log_and_bill` and
  `sahbi_memory_save`. It is stored in the message label, the commitment
  `source_context` (`mcp:openbot:<agent>`) or the person's notes (`[agent] ...`).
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
2. Give it a short description and the system instructions above, scoped to
   its job.
3. Attach the MCP server (or a subset of tools, if OpenBot supports per-tool
   selection).
4. Send a test message and check `projection_agents` / the agent UI for its
   name, then verify that `sahbi_log_and_bill` receives that `agentName`.

## 7. OpenBot automation API (optional)

With *Local scripts* on, OpenBot reads `url`/`token` from the automation folder
and exposes:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/v1/agents` | List agents |
| POST | `/v1/agents/{id}/messages` | Send a message to an agent |
| GET | `/v1/agents/{id}/deliveries/{deliveryId}` | Delivery status/answer |
| GET | `/v1/agents/{id}/pending` | Prompts/approvals waiting for a person |
| POST | `/v1/agents/{id}/context/clear` | Start a new chat |
| POST | `/v1/agents/{id}/settings` | Change account/model/effort |

The bundled CLI is `resources/cli/openbot-cli.mjs`
(`list`, `run`, `status`, `agent set-account|set-model|new-chat`).

This repo also ships `scripts/check-openbot-api.mjs`:

```bash
npm run check:openbot          # GET /v1/agents (read-only)
npm run check:openbot -- --send  # one test message + delivery answer
```

`--send` was verified live against the "Sahbi de FX" agent (answer: `OK`).

## 8. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `401 Unauthorized` | Wrong/missing Bearer secret |
| `503 SAHBI_MCP_SECRET is not configured` | Add it to `.env.local` and restart |
| `account_identities indisponible` | Apply `0006`–`0008` migrations |
| `Ce numéro n'est lié à aucun compte` | No account for this phone yet: call `sahbi_link_account` without a code (creates one), or send a CONNECT/ref |
| `429` on the website APIs | Rate limit (10-20 requests/minute per IP) |
| Agent does not see the tools | MCP server not attached, wrong URL, or agent needs a restart |

## 9. Security rules

- The service-role key never goes to OpenBot or the browser.
- Do not log CONNECT codes, MCP secrets or full phone numbers.
- Keep `/api/mcp` behind HTTPS in production (`sahbi.tn`).
- Rotate `SAHBI_MCP_SECRET` if it was shared outside the machine.

## 10. Message formats (one code per message)

| Context | Message | Never |
| --- | --- | --- |
| Session / writing to Sahbi | `Ahla ya Sahbi ! ref IF654C` or `... hetha code mte3i CONNECT:...` | both ref and CONNECT |
| Sharing your invitation | `Ahla ya Sahbi ! invite: SAHBI-ABC123` | ref + invite |
| Invitee on the website | The invitation is applied server-side when the session is created; the WhatsApp message only carries the session ref | sending the invitation twice |

The website builds these with `buildSessionMessage` (`src/lib/connect.ts`).

## 11. 3-minute field test (owner)

1. Run `npm run check:env` and open `http://localhost:3000/compte`.
2. Connect the second WhatsApp number to OpenBot, then from that number send:
   `Ahla ya Sahbi ! invite: SAHBI-XXXXXX`.
3. Expected: `/compte` shows the number under "WhatsApp lié" and +35 once;
   the host's invitation moves from "en attente" to "+75 validés" (275 total).
4. Ask Sahbi to save a preference or a reminder: credits decrease once, and a
   repeated identical message does not charge twice.
5. If nothing happens: check `/api/mcp` (401 = secret), the OpenBot MCP
   registration, and `inbound_events` / `messages` in Supabase.

Full details: `docs/FIELD_TEST.md`.

## 12. Pro expansion notes (email, browser, scheduling, sub-agents)

Keep the same identity/credit spine:

- **One MCP surface.** Every new capability is an MCP tool (or a namespaced
  group) on the Sahbi server, called by an OpenBot agent. OpenBot never
  receives the Supabase service-role key.
- **One identity.** The WhatsApp phone (or a linked identity) resolves to one
  `account_id`. New tools take `phone` or `code`, never `user_id`.
- **One billing path.** Every billed tool uses `record_token_usage` /
  `consume_openbot_usage` with an idempotency key; no parallel credit system.
- **Telemetry.** Every tool accepts `agentName` / `subAgent` and stores it.
- **Suggested namespaces:** `sahbi_mail_*` (read/draft/send with approval),
  `sahbi_browser_*` (open/read/click with approval), `sahbi_schedule_*`
  (reminders/routines), `sahbi_memory_*` (already).
- **Approvals.** External actions (send email, browser submit, payment) create
  an `action_approvals` row and execute only after `approved`.
- **Pro gating.** Add a `plan` column to `accounts` (or reuse `users.plan`) and
  check it inside the tool before charging; the MCP contract stays unchanged.
- **Scheduling.** OpenBot routines own the trigger; Supabase owns durable
  reminders and idempotency keys. Do not add a second cron in this repo.
- **Rate limits.** Per-account and per-tool in addition to the IP limiter; use
  a shared store when there are several instances.

## 13. Public Meta WhatsApp gateway

OpenBot's linked-device connector is built for a personal number: unknown
senders get a pairing code and must be approved by the owner. For a public
assistant (Pally / HeyKiwi style) the public channel is Meta WhatsApp Cloud API
(or a BSP), and OpenBot stays the agent brain.

Required variables:

| Variable | Purpose |
| --- | --- |
| `WHATSAPP_VERIFY_TOKEN` | Meta subscription handshake |
| `WHATSAPP_APP_SECRET` | `X-Hub-Signature-256` verification |
| `WHATSAPP_ACCESS_TOKEN` | Graph API send |
| `WHATSAPP_PHONE_NUMBER_ID` | Business phone number id |
| `OPENBOT_LOCAL_URL` / `OPENBOT_LOCAL_TOKEN` | OpenBot automation API |
| `OPENBOT_AGENT_ID` | Agent that answers (Sahbi de FX) |

Meta callback URL: `https://sahbi.tn/api/whatsapp/webhook`, subscribed to the
`messages` field. The route claims each message id in `inbound_events`, forwards
`[WhatsApp <phone> | message_id <id>] <text>` to the agent, polls the delivery,
and sends the answer back through the Graph API.

The owner's linked-device number remains available for direct chats in
OpenBot; it is not the public channel.

## 14. Reminder jobs

Tasks created with `sahbi_task_create` + `dueAt` insert a `scheduled_jobs` row.
A protected tick executes them:

```bash
curl -H "Authorization: Bearer $SAHBI_MCP_SECRET" https://sahbi.tn/api/jobs/run
```

Call it every few minutes from a cron, an OpenBot routine, or manually. It
claims due jobs atomically, sends the WhatsApp reminder to the user's number,
and marks each job `done` or `failed` (with `last_error`).

