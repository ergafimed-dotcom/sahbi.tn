> **CONFIDENTIEL | Usage interne uniquement.** Ne pas publier.

# Architecture - Sahbi (sahbi.tn)

Sahbi is a Tunisian WhatsApp assistant. The public channel is **Meta WhatsApp
Cloud API**, handled by this Next.js app; the answer is produced by **one
in-process brain** (Gemini + native function calling) with Supabase as the only
memory. OpenBot is not part of the reply path: it only consumes the MCP bridge
(`/api/mcp`) as an external client.

## Stack

| Layer | Choice |
| --- | --- |
| Runtime | Next.js 16 (App Router, Node runtime), React 19, TypeScript 6 |
| Database / auth | Supabase (Postgres, service role, RLS enabled with no policies) |
| Model | Gemini REST (brain, vision, audio; `gemini-3.5-flash-lite` / `-flash`), Groq (fast chat), OpenRouter (free then regular model for code/deep analysis) |
| Channel | Meta WhatsApp Cloud API (signature, text, image, document, audio) |
| External apps | Composio per-user sessions (Gmail, Canva, GitHub, ...) |
| Web | Exa primary, Tavily fallback |
| Media | `sharp`, `qrcode`; Azure Speech / edge-tts for voice replies |
| Scheduling | `scheduled_jobs` + `/api/jobs/run` + `vercel.json` cron (`*/5`) |

## Principles

1. **One brain.** Every WhatsApp turn goes through `runBrainTurn`
   (`src/brain/index.ts`): short-term history, durable memory, native tool
   calling and the action ledger in a single conversation.
2. **Identity comes from the server.** The model never receives `phone`; it is
   stripped from every tool schema and re-injected from the webhook sender
   (`src/brain/tools.ts`).
3. **Supabase is the source of truth.** Messages, preferences, commitments,
   approvals, pages and the action ledger live in Postgres; no local
   conversation file is read or written on the reply path.
4. **One message id, one effect.** `inbound_events` claims the Meta id;
   `upsert ... ignoreDuplicates` keeps a retry from duplicating a row.
5. **Sensitive actions need an explicit yes.** The brain parks
   `sahbi_app_execute` in `action_approvals`; the deterministic confirm flow
   executes it later and logs the real result.
6. **Reads do not pollute the ledger.** Only side-effecting tools append to
   `action_logs` (`LOGGED_TOOLS`).
7. **Server-only secrets.** `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`,
   `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `AZURE_SPEECH_KEY`,
   `SAHBI_MCP_SECRET` and provider tokens never reach the browser.

## Components

| Component | Location | Responsibility |
| --- | --- | --- |
| Website | `src/app/(site)/`, `src/components/` | Landing, docs, legal pages, `/compte` dashboard |
| Account API | `src/app/api/{account,session,qr,ref}` | CONNECT session, credits, QR/ref claims |
| WhatsApp gateway | `src/app/api/whatsapp/webhook/`, `src/whatsapp/` | Meta signature/parse/send, idempotency, debounce, media, brain call |
| Brain | `src/brain/` | Model loop, tool declarations, tool dispatcher, approvals |
| Prompt builder | `src/lib/prompt/` | ONE system prompt: identity, skills, Tunis clock, rules |
| Skills | `src/skills/` | 12 compact Tunisian playbooks + keyword router (budgeted) |
| Context | `src/lib/context/` | 12-message window, durable block, follow-up hints, degraded flags |
| AI routing | `src/lib/ai/` | Task -> provider chain (Groq / OpenRouter / Gemini), key pool, budgets |
| Voice replies | `src/lib/voice/` | Explicit-request detection, 120 s allowance, clip planner, Azure/edge-tts |
| MCP bridge | `src/mcp/`, `src/app/api/mcp/` | 21 stateless JSON-RPC tools (Bearer) for external agents |
| Jobs | `src/jobs/`, `src/app/api/jobs/run/` | Reminders, background tasks, retention, retries |
| Memory layer | `src/memory/` | Supabase repositories + approval lifecycle |
| Actions | `src/lib/actions/` | `action_logs` ledger (completed/failed/pending) |
| Pages | `src/lib/pages/` | Publish/edit pages on `my.sahbi.tn` |
| Privacy | `src/lib/privacy/` | Account/message deletion, 7-day purge |
| External apps | `src/lib/composio/` | Per-user toolkits, connect links, execution results |
| Web search | `src/lib/search/` | Exa + Tavily fallback |
| Gemini client | `src/lib/gemini/` | REST calls, multimodal analysis, function calling |
| Support widget | `src/app/api/support/` | Gemini-backed site support + local fallback |

## WhatsApp message flow (text)

```
Meta Cloud API
  -> POST /api/whatsapp/webhook
     signature check (x-hub-signature-256)
     inbound_events claim (dedupe)
     identity: linked? else onboarding (max 2 prompts / 24h)
     invite code? deterministic reply, no LLM
     read receipt + typing (renewed every 20s)
     media: download + transcribe/analyse (audio, image, PDF, TXT)
     unavailable-media marker? deterministic resend request
     record inbound (messages)
     debounce 1.5s: if a newer inbound exists, the newer turn answers
     image request? generate + send image (parseImageRequest)
     deterministic flows: reminder, memory command, friendship,
       e-mail preview/approval, integration link, deletion
     buildTurnContext -> 12 messages + durable block (+ degraded flags)
     buildBrainPrompt  -> system prompt + user turn (quoted + follow-up)
     runBrainTurn      -> up to 4 model rounds / 8 tool calls
     sender.send       -> long/code answer becomes a page + link
     record assistant (Meta id) then bill usage
```

An empty brain answer finishes the turn quietly; a brain error is answered
honestly (apology message, event marked failed).

A reminder that names a day without an hour («فكرني غدوة») is never created
silently: the bot asks for the exact time first, and every confirmation shows
the resolved date and time in Tunisia time (`Africa/Tunis`).

Every outgoing `…sahbi.tn/cloud/<id>` link is HEAD-checked before delivery
(`src/lib/pages/links.ts`): a definitive 404 is replaced by an honest
placeholder, while a network doubt keeps the link. Pages live in the pages
worker's KV (`cloudflare/pages-worker`), shared by `sahbi.tn`,
`agent.sahbi.tn` and `my.sahbi.tn`.

## The brain

- `src/brain/index.ts`: `runBrainTurn` — max 4 rounds and 8 tool calls,
  preserves each `thoughtSignature` (required by Gemini 3 on tool follow-ups),
  and asks once more for a plain answer when the budget is exhausted.
- `src/brain/tools.ts`: the brain may call **19 of the 21 MCP tools**. The
  `phone` property is stripped from every schema and injected server-side.
  `sahbi_app_execute` is parked for confirmation (10-minute TTL); its approval
  row and a `pending` ledger row are created together.
- Excluded from the brain: `sahbi_link_account`, `sahbi_log_and_bill`
  (handled deterministically by the channel / MCP only).

## AI keys and routing

- Keys are read only from the server environment (`src/lib/contracts/env.ts`
  names, `src/lib/env/server.ts` schema). They are never stored in Supabase
  and never logged: logs and billing labels use aliases (`gemini#2`, `groq#1`).
- `GEMINI_API_KEYS` is an ordered pool (comma separated); without it the
  legacy single `GEMINI_API_KEY` is the pool. `GEMINI_KEY_ROLES` maps a task
  to a 1-based pool index: `vision=2,audio=3,chat=1,writing=4,drafting=5,complex=6`.
  A task without a role uses the first key, and every key remains a fallback.
- `src/lib/ai/keys.ts` parses the pool/roles; `src/lib/ai/router.ts` maps a
  task to an ordered target chain and runs it with a total budget:
  - `chat` -> Groq first (fast everyday conversation), then Gemini;
  - `writing` / `drafting` -> Gemini first, then Groq;
  - `complex` / `code` -> OpenRouter free model, then the regular model, then
    Gemini (deep analysis and whole HTML pages);
  - `vision` / `audio` -> Gemini only.
  Only transient failures fall back: expired/missing credits (401/402),
  unknown model (404), throttling (408/409/429), 5xx and timeouts. A 400/422
  or a truncated answer stops immediately.
- `GROQ_API_KEY` + `GROQ_MODEL` enable `src/lib/ai/groq.ts` as the text-only
  fast path (OpenAI-compatible, `GROQ_BASE_URL` defaults to
  `https://api.groq.com/openai/v1`). Groq never serves voice, images, code or
  the brain's tool-calling rounds.
- `OPENROUTER_API_KEY` + `OPENROUTER_FREE_MODEL` / `OPENROUTER_MODEL` enable
  `src/lib/ai/openrouter.ts` for long/code/research text
  (`OPENROUTER_BASE_URL` defaults to `https://openrouter.ai/api/v1`). The free
  model is tried first on every key; a 402/429 falls through to the regular
  model.
- `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `AZURE_SPEECH_KEY` (and its region)
  accept a comma-separated list (`key1,key2`): values are trimmed,
  de-duplicated, and each key becomes one attempt in the same bounded
  fallback chain. Azure regions pair with keys by position, or one region
  serves every key.
- The WhatsApp brain records its attempts in the existing `recordUsage`
  label: `WhatsApp fast reply · chat/gemini/gemini-3.5-flash-lite/gemini#2`.

## Prompt and skills
- `src/lib/prompt/system-prompt.ts`: `buildSystemPrompt` assembles, in order:
  the dialect core, the selected skills, the live **Africa/Tunis** date and
  time, accuracy rules, tool/approval rules, an optional degraded-context
  notice, and the durable memory block.
- `src/skills/catalog.ts`: 12 compact playbooks (dialect core, bills, money,
  admin, work/study, family/daily, trust/safety, day planning, quick
  decisions, study/summary, calm/focus, task craft), distilled from the
  historical external skill pack and `sahbi2027.txt`. No research tables, no fixed
  prices.
- `src/skills/router.ts`: keyword scoring, max 2 situational skills, always
  the core, total budget `SKILL_CHAR_BUDGET = 4600` characters.
- `src/lib/context/follow-up.ts`: «كمّل»، «بدلو»، «ترجملي» get an explicit
  pointer to the previous user topic.
- `src/whatsapp/brain-turn.ts`: single composition point used by the route
  (prompt + user turn), unit tested without Meta/Gemini.

## Context and memory

| Layer | Content | Limit |
| --- | --- | --- |
| Short term | `messages` for this user, oldest first | 12 |
| Durable | `preferences` (`profile:name`, `memo:*`, custom keys) | 8 + 8 |
| Tasks | open `commitments` | 6 |
| Actions | `action_logs` (real effects only) | 5 |
| Approvals | pending, not expired | 3 |

- Every sub-query failure is recorded in `TurnContext.degraded`; the prompt
  forbids turning a transient failure into a denial.
- Retention keeps the newest **30** rows per user. It runs inline (chunked
  deletes of 50 ids, to avoid a silent 414) and again on every job tick.
- «انسى» deletes the preference and the messages that quote it
  (`eraseMessagesMentioning`).

## Human rhythm

- Read receipt first (blue checks land immediately), then a short pause
  before the typing indicator: 400 ms + 6 ms per character, capped at 1.5 s
  (`src/whatsapp/rhythm.ts`). The indicator is renewed every 20 s; the Cloud
  API only exposes the `text` typing indicator.
- Bursts: a message with a continuation already waiting (later in the same
  Meta payload, or stored during the 1.5 s window) is never answered. The
  last message answers for all of them and reads the earlier ones from
  `messages`; every inbound is recorded first, so nothing is lost.
- Long answers are split on meaning (`src/whatsapp/text-split.ts`): sentence
  ends first, then words. A URL, a number or an emoji is never cut in half;
  batches stay under 4096 characters, are balanced, and are separated by a
  350 ms breath.
- Reactions: at most one emoji per answered message, feeling first (praise,
  joke, anger, sadness, surprise, confusion) then intent (search, bill,
  reminder, link, image). Best-effort only: no reaction when `sender.react`
  is not wired or the message id is missing, a failed reaction never blocks
  the answer, and `SAHBI_REACTIONS=off` disables them.

## Media handling

- Audio: download + transcribe -> `[تفريغ صوتي] ...`. Transcription uses
  the dedicated `gemini-3.5-transcribe` model (measured ~0.5-1.8 s on a 5 s
  OGG Opus clip; chat models took 35-45 s and often timed out) with a 15 s
  **total** budget (`TRANSCRIBE_TIMEOUT_MS`), retrying once only if budget
  remains. The MIME type is reduced to its base form
  (`audio/ogg; codecs=opus` -> `audio/ogg`). Download and transcription
  timings (ms, bytes, mime, model) are logged as `whatsapp.media_download`
  and `whatsapp.media_transcribed`. A failure is answered honestly (voice
  apology) and logged as `whatsapp.media_failed`.
- Media download calls carry a 30 s abort signal.
- Image/PDF/TXT: download + analyse -> `[file] ...`; invoices can offer a
  reminder (never create it without an explicit yes).
- Markers such as `<document omis>`, `<message vocal omis>`,
  `<image omise>`, `[Image omitted]` or `صورة محذوفة`
  (`src/whatsapp/media-notice.ts`):
  - marker alone -> deterministic "resend it" reply, no model call;
  - marker + real text -> the marker is stripped and a system note tells the
    model the attachment is unreadable, so it never guesses the content.

## Voice replies (on demand)

- Never automatic: `parseVoiceReplyIntent` requires an explicit target
  («بصوتك»، «رسالة صوتية»، «réponds en vocal») plus a request cue; a mention of
  an inbound audio is ignored and any negation («بلا صوت») disables it.
- **120 s lifetime per user**, stored in `voice_reply_budgets` and changed only
  by atomic RPCs (`voice_budget_status/claim/settle`, migration 0030). Voice
  never consumes credits.
- `src/lib/voice/plan.ts` cuts the answer into clips capped at 5/15/25 s
  (default 15), packs short sentences and never crosses the remaining
  allowance. The estimated seconds are reserved before synthesis, then the
  unused part is refunded.
- Providers: Azure Speech `ar-TN-HediNeural` (primary), then an optional HTTP
  edge-tts gateway. A provider failure refunds the reservation, and the caller
  falls back to the text answer so the user is never left without a reply.
  Duration is measured from the real MP3 frames (`src/lib/voice/mp3.ts`).
- Wired in the webhook core after the brain answers: `voiceReply` sends the
  clips, `recordVoiceReply` logs the spoken answer as the assistant turn. When
  voice is asked but cannot be produced (allowance finished, no provider,
  synthesis error), the text answer still goes out, followed by a short
  notice. Voice is off by itself until `AZURE_SPEECH_KEY` /
  `AZURE_SPEECH_REGION` (or `EDGE_TTS_ENDPOINT`) are set and migration 0030 is
  applied.

## Tools (MCP)

All 21 tools are in `src/mcp/tools.ts`; the MCP server is stateless JSON-RPC
2.0 (`initialize`, `ping`, `tools/list`, `tools/call`) and requires
`Authorization: Bearer $SAHBI_MCP_SECRET` (or `x-sahbi-mcp-secret`).

| Group | Tools |
| --- | --- |
| Account | `sahbi_get_user_context`, `sahbi_link_account`, `sahbi_log_and_bill` |
| Memory | `sahbi_memory_save`, `sahbi_memory_search` |
| Tasks | `sahbi_task_create`, `sahbi_task_list`, `sahbi_task_complete`, `sahbi_task_snooze` |
| Recurring | `sahbi_recurring_list`, `sahbi_recurring_cancel` |
| Apps | `sahbi_app_connect`, `sahbi_app_list_tools`, `sahbi_app_execute`, `sahbi_app_status` |
| Web | `sahbi_web_search`, `sahbi_web_extract` |
| Pages | `sahbi_page_publish`, `sahbi_dashboard_link`, `sahbi_page_list`, `sahbi_page_delete` |

Deterministic paths (never delegated to the model): invite codes, friendship
duration, memory commands, reminders, image generation, e-mail preview +
`GMAIL_SEND_EMAIL` confirmation, integration connect links, deletion flows.

## Approvals and the ledger

- `sahbi_app_execute` (brain) and the e-mail flow create a preview first.
- A whole-message confirmation is accepted (`src/lib/approvals/confirmation.ts`):
  `أكد، اكد، نعم، أيوه، واه، صحيح، موافق، بعثو، ابعثها، تم، ok, oui, yes,
  send it, confirm`. Sentences that merely contain «نعم» never execute.
  Ambiguous «ماشي» is deliberately not a yes.
- On approval the pending ledger row is updated (not duplicated); a real
  failure is stored as `failed` with the provider error.
- Ledger kinds: task, memory, page, dashboard, app connect/execute, search,
  email, background.

## Jobs

- `scheduled_jobs`: `commitment_reminder`, `background_task`,
  `messages_retention`.
- `/api/jobs/run` (Bearer `SAHBI_MCP_SECRET` or `CRON_SECRET`) claims due
  jobs, executes them, purges due account deletions and trims messages.
- Failures are retried with exponential backoff (30s, 1min, 2min, capped at
  30min, 3 attempts) before being parked as `failed`.
- `vercel.json` schedules the tick every 5 minutes; `Run.bat` runs the same
  app locally.

## Self-learning (migration 0031)

- `SAHBI_LEARNING_ENABLED=true` turns it on. Turn signals (corrections, repeated
  questions, tool errors, style asks, positive/negative feedback) are stored
  after the reply and deduplicated per user over 6 h.
- The daily pass in `/api/jobs/run` distils repeated canonical signals AND runs
  an LLM self-critique over the last 36 h of messages: proposals are
  schema-checked, scrubbed (no links/emails/long numbers) and deduplicated before
  they become lessons. A critique failure never blocks the deterministic pass.
- The weekly pass merges near-duplicates and retires weak/stale lessons.
- Lessons are compacted into the `sahbi_evolution_compass` row (≤ 2000 chars)
  and injected into the WhatsApp and site system prompts («بوصلة التطوير النشطة»).
- `GET /api/jobs/run?learning=force` (same Bearer secret) forces the daily pass.

## API endpoints

| Route | Auth | Purpose |
| --- | --- | --- |
| `GET/POST /api/whatsapp/webhook` | Meta signature / verify token | WhatsApp handshake and inbound messages |
| `POST /api/mcp` | Bearer secret | MCP JSON-RPC (21 tools) |
| `GET /api/jobs/run` | Bearer secret | Durable job tick + retention + deletions (+ `?learning=force` daily pass) |
| `POST /api/support` | rate limit 10/min | Site support widget |
| `/api/account`, `/api/session`, `/api/qr`, `/api/ref/[ref]` | per route | Account, CONNECT session, QR, referrals |
| `/api/chat` | rate limit 12/min + verified email session | Public site chat ("Essayer ici"): refuses with `gate: "verify"` until the account is verified, then answers with the account plan/balance. `SAHBI-XXXXXX` is explained to the model as the WhatsApp activation code |
| `/api/email/start`, `/api/email/verify` | rate limit + code TTL/attempts | Email activation: 6-digit code (Resend) then account opening. Fully separate from WhatsApp identities and invitation rewards |
| `/r/[ref]`, `/api/canva/*` | per route | Short refs, Canva connect callback |

## Environment (names only)

`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`,
`SAHBI_MCP_SECRET`, `CRON_SECRET` (optional),
`GROQ_API_KEY`, `GROQ_MODEL` (optional fast path),
`OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `OPENROUTER_FREE_MODEL` (optional
long/code path), `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`,
`AZURE_SPEECH_VOICE`, `EDGE_TTS_ENDPOINT`, `EDGE_TTS_VOICE` (optional voice),
`WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`,
`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_API_VERSION`,
`SAHBI_REACTIONS` (optional, `off` disables reaction hints),
`COMPOSIO_API_KEY`, `EXA_API_KEY`, `TAVILY_API_KEY`,
`SAHBI_PAGES_BASE_URL`, `SAHBI_PAGES_ADMIN_SECRET`, `SAHBI_MY_BASE_URL`,
`RESEND_API_KEY`, `SAHBI_EMAIL_FROM`, `SAHBI_EMAIL_SECRET` (optional pepper),
`NEXT_PUBLIC_*`.
`.env.local` is untracked; only `.env.local.example` is committed.

## Supabase schema

| Migration | Contents |
| --- | --- |
| `0001_init.sql` | `users`, `messages`, `daily_usage` |
| `0002_memory_scheduler.sql` | `people`, `commitments`, `preferences`, `action_approvals`, `scheduled_jobs` |
| `0003_accounts_credits.sql` | `accounts`, `account_codes`, `credit_entries`, account RPCs |
| `0004`-`0005` | short session refs, QR claims |
| `0006_openbot_bridge.sql` | `account_identities`, `inbound_events`, link/billing RPCs (historical filename; still used by the channel) |
| `0007`-`0008` | referral rewards, WhatsApp-verified identity |
| `0009`-`0012` | invite codes, referral fallback, waitlist |
| `0013`-`0016` | per-user integrations and Composio sessions |
| `0017`, `0020` | user pages and page HTML |
| `0018`-`0019` | deletion requests and hardening |
| `0021_action_logs.sql` | deterministic action ledger + index |
| `0022_bot_config_and_free_plan.sql` | `bot_config`, account plan, Free credit rules (120 + 4×25), credit packs, invitation form |
| `0023_paid_plan_perks_and_usage_floor.sql` | paid-only app linking / extra sessions, clamped usage charge, current prices |
| `0024_out_of_credits_copy.sql` | natural Darja for the zero-credit message |
| `0025_initiatives_and_style_config.sql` | initiative bookkeeping table, sweep index, initiative/style bot_config |
| `0026_initiative_controls.sql` | per-conversation pause, global switch, dashboard index |
| `0027_payments.sql` | `payment_intents`, plan expiry, idempotent `complete_payment`, `expire_plans` |
| `0028_media_free_and_image_charge.sql` | media reading stays Free, fixed image charge, accurate plan copy |
| `0029_final_credit_equation.sql` | 200 welcome credits, 300 cap, 2 500 tokens per credit |
| `0030_voice_reply_budget.sql` | `voice_reply_budgets`, 120 s per user, atomic claim/settle RPCs |
| `0033_invite_tree.sql` | invitation tree quotas, slot reservation RPCs |
| `0034_unify_invitation_codes.sql` | one invitation code per account |
| `0035_email_verification_and_site_chat.sql` | `accounts.email`, `email_verification_codes`, `site_chat_visitors`, email/site-chat RPCs |
| `0036_separate_code_families.sql` | first split of the code families (later corrected by 0037) |
| `0037_restore_code_families_and_father_free.sql` | restores `SAHBI-XXXXXX` as the father code (activation + invitation, 4 child slots) and `WA.ME-REF-XXXXXX` as the wa.me conversion ref only; reverses the alias ledger; adds `invite_tree."Father_free"` (`FREE` / `NOT`) |

All tables have RLS enabled with no policies: only the service role can read or
write.

## Verification

```
npx tsc --noEmit --incremental false
npx eslint .
npx vitest run
npm run build
```

Unit tests cover the brain loop, tool registry, context builder, skills router,
prompt builder, follow-up, confirmations, media markers, webhook core,
Composio helpers, jobs and privacy. The WhatsApp
route itself is exercised through the `handleMetaWebhook` dependency-injected
core.

## Known gaps

- `background_task` has an executor but no product producer yet; retention and
  reminders are the jobs that actually run.
- No summarisation of long-term memory: the newest 30 messages are kept, the
  window sent to the model is 12.
- The website support widget keeps its own prompt (site facts) instead of
  calling `buildSystemPrompt`.
- The in-memory rate limiter on `/api/*` is per instance; use a shared store
  when running several instances.
- `docs/QA_GUARDRAILS.md` is a historical snapshot; `docs/OPENBOT_BRIDGE.md`
  documents the MCP bridge only.
