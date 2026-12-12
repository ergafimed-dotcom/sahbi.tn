> **CONFIDENTIEL | Usage interne uniquement.** Ne pas publier.

# QA, Guardrails & Security Audit - Sahbi (sahbi.tn)

> **Historical document.** This audit covers the Meta Cloud API / old agent
> stack that was removed in the OpenBot migration. It is kept for traceability;
> see `docs/ARCHITECTURE.md` for the current design.

**Auditor:** QA/guardrails sub-agent (#4)
**Snapshot:** 2026-12-06T02:56+01:00 (Africa/Tunis) - 40 files under `src/`,
1 SQL migration under `supabase/migrations/`.
**Scope:** foundation modules + everything other agents had written at snapshot.
**Method:** static reading of every `src/` file, targeted greps, `tsc --noEmit`,
`eslint .`, `vitest run src/lib/__tests__`.

> This is a point-in-time audit while other agents were still writing files.
> Re-run the commands below after the final integration. Nothing here is a
> substitute for an end-to-end test with real Meta/Supabase/Gemini credentials.

## Findings by severity

| ID  | Severity | File:line | Summary |
| --- | -------- | --------- | ------- |
| H-1 | High     | `supabase/migrations/0001_init.sql:76-84` | RPC execute revoked from `public`/`anon`/`authenticated` but never granted to `service_role` - the only caller. |
| M-1 | Medium   | `src/app/api/webhook/route.ts:80-95` | Body-size limit is enforced only after the whole body is buffered. |
| M-2 | Medium   | `src/app/api/webhook/route.ts:97-111` | Webhook signature verification silently skipped when `WHATSAPP_APP_SECRET` is unset. |
| L-1 | Low      | `src/lib/whatsapp/client.ts:31-33` | Silent catch: Meta error body parse failure returns `null` without a log. |
| L-2 | Low      | `src/lib/whatsapp/client.ts:107-109` | Silent catch: unparseable success body yields `messageId: null`. |
| L-3 | Low      | `src/lib/supabase/client.ts:1-28` | Service-role client is "server-only" by comment only; no bundler guard. |
| L-4 | Low      | `.gitignore:11-13` | `.env.production` / `.env.development` are not ignored (only `.env`, `.env.local`, `.env*.local`). |
| L-5 | Low      | `src/lib/whatsapp/client.ts:100` | Meta error text stored in `AppError.context.metaError` and logged verbatim; may contain recipient details. |
| I-1 | Info     | `src/lib/whatsapp/client.ts:18` | Hardcoded 10s send timeout, separate from the env-configured `LLM_TIMEOUT_MS`. |
| I-2 | Info     | `vitest.config.ts:1` | Vite warns about ESM syntax in a CJS-loaded config file. |
| I-3 | Info     | `src/app/api/webhook/route.ts:41` (also `client.ts`, `handler.ts`) | Direct `env.VAR` access instead of `SERVER_ENV` constants. Type-safe, but diverges from the contracts guidance. |
| I-4 | Info     | `src/lib/agent/handler.ts:77-92` | Quota is consumed before the LLM call; failed turns still count against the user. Product decision to confirm. |
| I-5 | Info     | `src/lib/supabase/usage.ts:34-44` | On rejection `UsageDecision.count` reports the limit, not the stored count (documented approximation). |

Counts: **1 High, 2 Medium, 5 Low, 5 Info.**

## Finding details

### H-1 - RPC not executable by `service_role` (needs confirmation on a real project)

`src/lib/supabase/usage.ts:21` calls `increment_daily_usage` through the
service-role client. The migration revokes EXECUTE from `public`
(`0001_init.sql:76`) and from `anon, authenticated` (`:81`), but never runs
`grant execute on function public.increment_daily_usage(uuid, date, int) to service_role;`.
In PostgreSQL, function EXECUTE is granted to `PUBLIC` by default; after the
revoke, non-owner roles lose it unless explicitly granted. If Supabase does not
grant it elsewhere, every message would fail with `DB_ERROR`.

Verify on staging:

```sql
-- as postgres: check the ACL for a service_role entry
select proacl from pg_proc where proname = 'increment_daily_usage';
-- then impersonate the API role
set role service_role;
select public.increment_daily_usage('<uuid>', current_date, 15);
```

If it fails, add the grant in the migration. This is the persistence agent's
file, so it is reported here rather than edited.

### M-1 - Body size checked after buffering

`route.ts:68-78` checks `content-length` first, but that header is advisory
and absent on chunked requests. `await request.text()` (`:82`) buffers the
whole body before the real byte check (`:88-95`). On Vercel the platform
request limit mitigates this; self-hosted deployments are more exposed.
Recommendation: read the body with a hard cap (stream + abort) or rely on a
reverse-proxy limit documented in the README.

### M-2 - Signature check skipped without app secret

`route.ts:99-111`: when `WHATSAPP_APP_SECRET` is unset, the route accepts any
JSON POST and only logs a warning. The env contract marks the secret
"recommended", so this is by design, but a production deployment missing the
secret would accept forged webhooks. Recommendation: fail closed
(`500`/`401`) when `NODE_ENV === "production"`.

### L-1 / L-2 - Silent catches in the WhatsApp client

Both are deliberate best-effort fallbacks around JSON parsing, and the
contract allows `messageId: null`. No user-visible failure is hidden, but a
`logger.debug` with the parse error would help debugging.

### L-3 - Server-only by convention

`getSupabaseAdmin()` holds the service-role key but nothing prevents a client
component from importing it. The `server-only` package is **not installed**,
so adding `import "server-only"` would itself need a dependency. Next's
server/client boundary is the only current guard.

### L-4 - Env files in `.gitignore`

`.gitignore` covers `.env`, `.env.local` and `.env*.local`. Next.js also loads
`.env.production`, `.env.development` and `.env.test`; a committed
`.env.production` could leak secrets. Recommendation: ignore `.env*` except
`.env.example`.

### L-5 - Meta error text logged verbatim

`client.ts:100` stores `metaError` in the AppError context. The logger redacts
keys matching `token|secret|api[-_]?key|authorization|password|cookie|signature`,
and `metaError` does not match, so the text is emitted as-is. Meta error
messages can echo the recipient number or request metadata. Recommendation:
truncate/sanitize before logging.

## What is verified

- [x] **Unit tests:** `npx vitest run src/lib/__tests__` -> 5 files, 41 tests
  passed (phone, date, logger, contracts, env).
- [x] **Typecheck:** `npx tsc --noEmit` -> exit 0 at the final snapshot.
  (It was red earlier only because `@/lib/agent/handler` did not exist yet.)
- [x] **Lint:** `npx eslint .` -> exit 0 with the Next 16 flat config
  (`eslint.config.mjs`).
- [x] **No `console.*` outside `src/lib/logger.ts`** (grep).
- [x] **No `any`** in `src/` (grep; the only hit is the word "any" in a comment).
- [x] **No `process.env` at module scope outside `src/lib/env/`** (grep; test
  files intentionally mutate it).
- [x] **No TODO/FIXME/XXX/HACK** in `src/` or `supabase/` (grep).
- [x] **No real secrets** in `src/`, `.env.example`, `README.md`, `docs/`
  (pattern scan for Google/OpenAI/Meta/JWT/PEM-shaped values; all hits are
  placeholders or test strings).
- [x] **`.env.example` parity:** all 15 variables declared in
  `src/lib/contracts/env.ts` are present (scripted check).
- [x] **Webhook signature logic** (`src/lib/whatsapp/signature.ts`): HMAC-SHA256
  over the raw body, `sha256=` prefix + 64-hex validation, constant-time
  compare. Webhook verify-token compare is also constant-time
  (`route.ts:27-31`).
- [x] **Inbound parser** (`src/lib/whatsapp/parser.ts`) has no `throw` path and
  narrows every untrusted field before use.
- [x] **Outbound client** validates the recipient and body, truncates to the
  4096-char WhatsApp limit, aborts on timeout and clears the timer.
- [x] **Logger redaction** is covered by tests: nested `token`/`apiKey`/
  `secret`/`authorization`/`password`/`cookie`/`signature` keys become
  `[REDACTED]`; `serializeError(AppError)` keeps the code but no secrets.
- [x] **Migration structure:** RLS enabled on `users`, `messages`,
  `daily_usage` with zero policies; FKs, check constraints, an index for
  history reads; `increment_daily_usage` is `security definer` with a fixed
  `search_path` (see H-1 for the ACL gap).

## What is NOT verified

- [ ] `npm run build` / `next build` - **not run** (forbidden in this task's
  scope, and it would race with other agents' writes).
- [ ] Landing page render, responsiveness and accessibility - not tested in a
  browser.
- [ ] End-to-end WhatsApp round trip (Meta webhook -> agent -> Gemini ->
  Supabase -> outbound send) - needs real credentials.
- [ ] Signature verification against a real Meta payload.
- [ ] Applying `0001_init.sql` to a real Supabase project and the
  `service_role` RPC grant (H-1).
- [ ] RLS behavior when probed with the `anon` key (policies are intentionally
  absent; not tested against a live project).
- [ ] Runtime behavior of `waitUntil` on Vercel.
- [ ] Concurrency/load behavior of the daily quota RPC.
- [ ] Tests for `agent/`, `supabase/`, `gemini/`, `whatsapp/` - at snapshot only
  the foundation modules had tests.
- [ ] Secrets management in deployment (Vercel env vars) - outside this repo.

## Reproduce

```bash
npx vitest run src/lib/__tests__   # 5 files / 41 tests
npx tsc --noEmit                  # exit 0 at snapshot
npx eslint .                      # exit 0 at snapshot
grep -rn "console\." src --include='*.ts' --include='*.tsx'
grep -rn -E "(: *any\b|as any|any\[\])" src --include='*.ts' --include='*.tsx'
grep -rn -E "TODO|FIXME|XXX|HACK" src supabase
```

## Post-integration update (lead gatekeeper)

- **H-1 resolved (statically):** `supabase/migrations/0001_init.sql` now grants EXECUTE on `increment_daily_usage` to `service_role` (role-guarded) after revoking it from `PUBLIC`/`anon`/`authenticated`. Still needs confirmation on a real Supabase project.
- **Build verified:** `npm run build` (Next.js 16.5, Turbopack) passes - `/` static, `/api/webhook` dynamic.
- **Final gate on the merged tree:** `npm run typecheck` exit 0, `npm run lint` exit 0, `npm test` 41/41 passing.
- **Info finding resolved:** the Vitest config warning is gone after renaming `vitest.config.ts` to `vitest.config.mts`.
- **M-2 resolved:** webhook signature verification is now enforced in production (unsigned payloads get `401` when `WHATSAPP_APP_SECRET` is missing or invalid); it stays optional in development.
- **CTO sign-off applied:** `PRO_DAILY_LIMIT` default is now 150 with a soft fair-use warning at 120 for Pro users; `npm run check:env` preflight added (required env vars + Supabase connectivity + `increment_daily_usage` EXECUTE probe).

## Post-integration QA (Sub-Agent 4, second pass)

**Snapshot:** 2026-12-06, after sub-agents 1-3 landed and the lead wired
`src/composition/index.ts` + the webhook/scheduler routes. The four layers
(`gateway`, `agent`, `memory`, `scheduler`) are now real directories with public
indexes; `src/lib/agent/handler.ts` no longer exists. The 41-test figure in the
lead update above predates the layer merges.

**Commands run in this pass:**

| Command | Result |
| --- | --- |
| `npx vitest run src/integration` | 3 files, **27 tests passed** |
| `npx vitest run` (whole suite) | 30 files, **234 tests passed** |
| `npx tsc --noEmit` | exit 0 |

`eslint` and `next build` were not re-run in this pass (out of scope here).

### New integration coverage

- `src/integration/__tests__/scenario.test.ts`
  - Full in-memory run of «ذكّرني غداً الصباح نبعث الملف لسامي ونأكد الحجز»
    through the REAL gateway normalizer, agent orchestrator, rule-based
    planner, tool registry, memory service, approval service and scheduler.
    Only `ReplyGenerator` (fixed Derja text) and `MessageSender` (capturing)
    are fakes. Asserts: account created for the sender; inbound + assistant
    turns persisted with the inbound `trace_id`; two reminder commitments
    (`due_at` = tomorrow 08:00 Africa/Tunis = `07:00Z`) and one
    `commitment_reminder` job pointing at a stored commitment; Derja outbound
    carrying the same `trace_id`; a second user has no turns, commitments,
    preferences and cannot cancel the first user's job; the job fires once at
    its due time; re-enqueueing the same job spec is a no-op.
  - Approval leg: a pending `send_message` approval answered with "ey" is
    approved, its stored action is executed, the confirmation is sent and
    persisted, no LLM call happens, and every outbound keeps the trace id.
- `src/integration/__tests__/idempotency.test.ts`
  - Gateway queue: the same Meta message normalized twice has the same
    `event_id`; the retry is `"duplicate"` even after the original was
    dequeued.
  - Scheduler: enqueueing the same `idempotency_key` twice returns the same
    job id and the job sends exactly once.

### Where dedupe actually lives (audited)

| Mechanism | Status | Detail |
| --- | --- | --- |
| `EventQueue.enqueue(event_id)` | **Real** | `src/gateway/queue.ts`; bounded seen-id history (4x capacity), process-local, in-memory. |
| `ScheduledJob.idempotency_key` | **Real** | In-memory map; Supabase `scheduled_jobs.idempotency_key unique` + `ON CONFLICT DO NOTHING`, atomic `pending -> running` claim. |
| `ActionApproval` status transition | **Real** | `pending -> approved/rejected/expired` is conditional on the current status, so one approval executes once. |
| Daily quota `(user_id, usage_date)` | **Real** | Composition calls the atomic `increment_daily_usage` RPC per Africa/Tunis day. |
| `OutboundMessage.idempotency_key` | **Carried, not enforced** | The agent/scheduler set it, but `sendOutbound` has no sent-store; it does not suppress duplicate sends. |
| Agent inbound dedupe / `messages.wa_message_id` | **Absent** | The orchestrator never claims `wa_message_id`; `MemoryService.conversation.append` never writes it. The unique column in `0001_init.sql` is currently unused. |

**Honest consequence:** Meta retries are absorbed only by the gateway queue
while its in-memory history survives. A redelivery after a process restart (or
on another instance) reaches the orchestrator again and produces a second
inbound turn, a second commitment, a second job (new commitment id -> new key)
and a second reply. No agent-level dedupe was invented here; a durable
`wa_message_id` claim in the memory port is the missing piece.

### What is now verified

- [x] In-memory end-to-end pipeline (gateway normalization -> orchestrator ->
      planner -> tools -> memory -> scheduler outbound).
- [x] HITL approvals end to end (request -> Derja yes -> execute -> confirm),
      plus the existing agent/memory approval unit tests.
- [x] Quiet hours: `src/scheduler/__tests__/quiet-hours.test.ts` and the
      defer/resume case in `scheduler.test.ts`; the e2e reminder at 08:00 local
      is delivered (not wrongly deferred).
- [x] Per-user isolation in memory (all repositories partition by user id) and
      in scheduler job operations (cancel/snooze scoped by user).
- [x] Trace propagation in-memory: inbound event trace on the reply and on
      persisted turns/commitments; every captured outbound has a trace id.
- [x] Contract invariants (`contracts.test.ts`) still pinned.

### What remains unverified

- [ ] Live Supabase: migrations applied, RLS behavior, `service_role` RPC
      grant (H-1 still needs a real-project check), real row mapping.
- [ ] Live Meta WhatsApp: signature check against a real payload, outbound
      send round trip, retry/redelivery behavior.
- [ ] Live Gemini: model routing and timeout behavior against the real API.
- [ ] Media transcription/vision hooks: `MediaRef` crosses the gateway, but no
      transcription or vision step exists; the agent answers "text only".
- [ ] WebSocket channel: declared in `CHANNELS`, but only WhatsApp is
      implemented end to end.
- [ ] Production cron auth: `/api/scheduler` enforces `CRON_SECRET` when set
      and fails closed in production, but the route has no automated test.
- [ ] Vercel `waitUntil` background behavior, multi-instance queue semantics,
      and load/concurrency behavior.
- [ ] `next build` in this pass (not run here; earlier lead run reported green).

### Risks to track

1. **Duplicate processing on redelivery** (no agent-level dedupe; in-memory
   queue history is not durable) - highest practical risk for production.
2. **Outbound idempotency is advisory** - a retried send can double-send until
   a sent-store or provider-side dedupe exists.
3. **In-memory queue is per-process** - horizontal scaling breaks per-chat
   ordering and dedupe unless replaced by a durable queue.
4. **Failed scheduler jobs are terminal** until manually snoozed/re-enqueued;
   there is no automatic retry loop.

