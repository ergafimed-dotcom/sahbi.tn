# Voice replies (on demand)

Voice is a deliberate exception to the text-only WhatsApp flow: it only runs
when the person asks for it, and it is capped at **120 seconds per user**
(lifetime). It is independent from credits.

## Pieces

| File | Role |
| --- | --- |
| `src/lib/contracts/voice.ts` | Limits (120 s, 5/15/25 s clips) and types |
| `src/lib/voice/intent.ts` | Explicit-request detection, negation, clip cap |
| `src/lib/voice/plan.ts` | Duration estimate, clip packing, budget maths |
| `src/lib/voice/mp3.ts` | Real duration from MP3 frames |
| `src/lib/voice/providers.ts` | Azure Speech + optional edge-tts gateway |
| `src/lib/voice/store.ts` | Atomic Supabase claim/settle |
| `src/lib/voice/reply.ts` | Orchestration: reserve -> synthesize -> settle |

## Setup

1. Run `supabase/migrations/0030_voice_reply_budget.sql` in the SQL editor.
2. Set `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` (voice
   `ar-TN-HediNeural` by default). Both accept a comma-separated list:
   `AZURE_SPEECH_KEY=k1,k2` with one region, or
   `AZURE_SPEECH_REGION=westeurope,francecentral` paired by position, so a
   failing key/region rotates instead of losing the reply. Optionally set
   `EDGE_TTS_ENDPOINT` (comma separated) to self-hosted edge-tts gateways
   exposing `POST {endpoint}/synthesize` with `{text, voice, lang}` ->
   `audio/mpeg`.
3. No key means no voice: the path reports `no-provider` and the answer stays
   text.

## Wiring (done)

The webhook core owns delivery so logging and lifecycle stay in one place:

- `WebhookDeps.voiceReply` is called after the brain produced its answer, only
  when `sender.sendVoice` exists. It returns `{ clips }` (send them),
  `{ notice }` (no audio could be produced: allowance finished, TTS missing,
  provider error) or `null` (not a voice request).
- `WebhookDeps.recordVoiceReply` stores the spoken answer as the assistant
  turn (`messages.wa_message_id` stays null, `model = sahbi-voice`), so the next
  message still sees what was answered.
- On a `notice`, the core appends it under the text answer; on a synthesis or
  upload failure it sends the plain text answer. A voice problem never loses
  the reply.

The route supplies the implementation (`src/app/api/whatsapp/webhook/route.ts`):
intent from the user's message, `users.id` from the phone number, the atomic
Supabase store and `speechSynthesizersFromEnv()`.

## Guarantees

- A general mention of an audio message never triggers synthesis; negations
  win (`ما تجاوبنيش بصوت`).
- The reservation is atomic and cannot exceed what is left. Synthesis errors
  refund the whole reservation and let the caller send the text.
- Charging uses the measured MP3 duration, clamped to the reserved seconds.
- A reply is split into short clips (default 15 s, max 25 s) so WhatsApp gets
  natural voice notes, not one long monologue.
- Voice is off by itself: with no `AZURE_SPEECH_KEY`/`AZURE_SPEECH_REGION` and
  no `EDGE_TTS_ENDPOINT`, an explicit request gets the text answer plus a
  short notice instead of a failed silence.
