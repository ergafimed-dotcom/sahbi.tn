-- 0031_self_learning_backbone.sql
--
-- The self-learning backbone: capture what went wrong in a turn, distil the
-- repeated patterns into short behavioural lessons, and keep one compact
-- "evolution compass" that is injected back into the system prompt.
--
-- Three tables, service_role only:
--   * sahbi_learning_signals   -> raw, non-blocking observations (per user)
--   * sahbi_distilled_lessons  -> global lessons with a confidence score
--   * sahbi_evolution_compass  -> one row: the compact block (<= 2000 chars)
--
-- Privacy: signals keep a short excerpt (<= 500 chars, scrubbed by the app)
-- and a JSON payload; lessons never store user text, only canonical rules.
--
-- RLS is enabled with no policy on purpose: the browser never reads or writes
-- these tables. The bot uses the service role, which bypasses RLS.
--
-- Idempotent: safe to run twice in the Supabase SQL editor.

create extension if not exists vector;
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Raw signals (async capture, never on the reply path)
-- ---------------------------------------------------------------------------
create table if not exists public.sahbi_learning_signals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  message_id uuid references public.messages (id) on delete set null,
  signal_type text not null check (
    signal_type in (
      'correction',
      'repeat_question',
      'tool_error',
      'style_preference',
      'positive',
      'negative'
    )
  ),
  source text not null default 'whatsapp',
  excerpt text,
  payload jsonb not null default '{}'::jsonb,
  -- Stable sha256 of the observation (type + normalised key), used to merge
  -- the same habit seen again within a short window.
  fingerprint text not null,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint sahbi_learning_signals_excerpt_length
    check (excerpt is null or char_length(excerpt) <= 500)
);

comment on table public.sahbi_learning_signals is
  'Raw self-learning observations: corrections, repeats, tool errors, style asks.';

create index if not exists sahbi_learning_signals_type_created_idx
  on public.sahbi_learning_signals (signal_type, created_at desc);
create index if not exists sahbi_learning_signals_fingerprint_idx
  on public.sahbi_learning_signals (fingerprint, created_at desc);
create index if not exists sahbi_learning_signals_user_created_idx
  on public.sahbi_learning_signals (user_id, created_at desc);
create index if not exists sahbi_learning_signals_unprocessed_idx
  on public.sahbi_learning_signals (created_at)
  where processed_at is null;

alter table public.sahbi_learning_signals enable row level security;

-- ---------------------------------------------------------------------------
-- 2. Distilled lessons (global, canonical wording only)
-- ---------------------------------------------------------------------------
create table if not exists public.sahbi_distilled_lessons (
  id uuid primary key default gen_random_uuid(),
  category text not null check (
    category in ('dialect', 'tone', 'reasoning', 'coding', 'tool_usage')
  ),
  lesson text not null check (char_length(lesson) between 1 and 400),
  -- Unique canonical key: the same rule never creates a second row.
  signature text not null unique,
  evidence_count int not null default 1 check (evidence_count >= 1),
  confidence_score numeric(3, 2) not null default 0.50 check (
    confidence_score >= 0 and confidence_score <= 1
  ),
  -- Filled later by an embedding pass; V1 merges with deterministic Jaccard.
  embedding vector(768),
  status text not null default 'active' check (status in ('active', 'retired')),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  retired_at timestamptz
);

comment on table public.sahbi_distilled_lessons is
  'Canonical behavioural lessons distilled from repeated signals.';

create index if not exists sahbi_distilled_lessons_status_confidence_idx
  on public.sahbi_distilled_lessons (status, confidence_score desc);
create index if not exists sahbi_distilled_lessons_category_idx
  on public.sahbi_distilled_lessons (category);
create index if not exists sahbi_distilled_lessons_embedding_idx
  on public.sahbi_distilled_lessons
  using ivfflat (embedding vector_cosine_ops)
  with (lists = 100);

alter table public.sahbi_distilled_lessons enable row level security;

-- ---------------------------------------------------------------------------
-- 3. The active compass (single row)
-- ---------------------------------------------------------------------------
create table if not exists public.sahbi_evolution_compass (
  id smallint primary key default 1 check (id = 1),
  compass text not null default '' check (char_length(compass) <= 2000),
  version int not null default 0 check (version >= 0),
  lessons_used int not null default 0 check (lessons_used >= 0),
  checksum text,
  last_daily_run_at timestamptz,
  last_weekly_run_at timestamptz,
  updated_at timestamptz not null default now()
);

comment on table public.sahbi_evolution_compass is
  'One compact block of active lessons (<= 2000 chars) injected into the prompt.';

insert into public.sahbi_evolution_compass (id)
  values (1)
  on conflict (id) do nothing;

alter table public.sahbi_evolution_compass enable row level security;

-- ---------------------------------------------------------------------------
-- 4. RPCs used by the app (no free SQL from the client)
-- ---------------------------------------------------------------------------

-- Adds a signal, or bumps the repeat count when the same observation was
-- already recorded for this user in the last 6 hours. Returns the row id.
create or replace function public.learning_signal_add(
  p_user_id uuid,
  p_signal_type text,
  p_fingerprint text,
  p_source text default 'whatsapp',
  p_excerpt text default null,
  p_payload jsonb default '{}'::jsonb,
  p_message_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_repeat int;
begin
  if p_user_id is null then
    raise exception 'user_id requis';
  end if;
  if p_signal_type is null or p_signal_type not in (
    'correction', 'repeat_question', 'tool_error',
    'style_preference', 'positive', 'negative'
  ) then
    raise exception 'signal_type invalide: %', p_signal_type;
  end if;
  if p_fingerprint is null or char_length(p_fingerprint) = 0 then
    raise exception 'fingerprint requis';
  end if;

  select id,
         case
           when (payload->>'repeat') ~ '^[0-9]+$' then (payload->>'repeat')::int
           else 1
         end
    into v_id, v_repeat
    from public.sahbi_learning_signals
    where user_id = p_user_id
      and fingerprint = p_fingerprint
      and created_at > now() - interval '6 hours'
    order by created_at desc
    limit 1;

  if v_id is not null then
    v_repeat := coalesce(v_repeat, 1) + 1;
    update public.sahbi_learning_signals
      set payload = jsonb_set(payload, '{repeat}', to_jsonb(v_repeat), true)
      where id = v_id;
    return v_id;
  end if;

  insert into public.sahbi_learning_signals (
    user_id, message_id, signal_type, source, excerpt, payload, fingerprint
  )
  values (
    p_user_id,
    p_message_id,
    p_signal_type,
    coalesce(nullif(trim(p_source), ''), 'whatsapp'),
    left(p_excerpt, 500),
    coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('repeat', 1),
    p_fingerprint
  )
  returning id into v_id;

  return v_id;
end;
$$;

-- Upserts one canonical lesson: raises evidence, never lowers confidence, and
-- reactivates a lesson that had been retired.
create or replace function public.learning_lessons_upsert(
  p_category text,
  p_lesson text,
  p_signature text,
  p_confidence numeric,
  p_evidence int default 1
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_confidence numeric := least(0.99, greatest(0, coalesce(p_confidence, 0.50)));
  v_evidence int := greatest(1, coalesce(p_evidence, 1));
begin
  if p_category is null or p_category not in ('dialect', 'tone', 'reasoning', 'coding', 'tool_usage') then
    raise exception 'categorie invalide: %', p_category;
  end if;
  if p_signature is null or char_length(p_signature) = 0 then
    raise exception 'signature requise';
  end if;

  insert into public.sahbi_distilled_lessons (
    category, lesson, signature, evidence_count, confidence_score
  )
  values (p_category, p_lesson, p_signature, v_evidence, v_confidence)
  on conflict (signature) do update
    set lesson = excluded.lesson,
        category = excluded.category,
        evidence_count = public.sahbi_distilled_lessons.evidence_count + v_evidence,
        confidence_score = least(
          0.99,
          greatest(public.sahbi_distilled_lessons.confidence_score, excluded.confidence_score)
        ),
        last_seen_at = now(),
        status = 'active',
        retired_at = null
  returning id into v_id;

  return v_id;
end;
$$;

-- The compass as one jsonb object (null timestamps included).
create or replace function public.learning_compass_get()
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'compass', compass,
    'version', version,
    'lessons_used', lessons_used,
    'checksum', checksum,
    'last_daily_run_at', last_daily_run_at,
    'last_weekly_run_at', last_weekly_run_at
  )
  from public.sahbi_evolution_compass
  where id = 1;
$$;

-- Replaces the compass and stamps the run that produced it. The length check
-- is enforced here as well, so a buggy caller can never bloat the prompt.
create or replace function public.learning_compass_set(
  p_compass text,
  p_lessons_used int default 0,
  p_checksum text default null,
  p_kind text default 'daily'
)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_compass text := coalesce(p_compass, '');
  v_version int;
begin
  if char_length(v_compass) > 2000 then
    raise exception 'compass trop long: % caracteres', char_length(v_compass);
  end if;
  if p_kind is null or p_kind not in ('daily', 'weekly') then
    raise exception 'kind invalide: %', p_kind;
  end if;

  insert into public.sahbi_evolution_compass (
    id, compass, version, lessons_used, checksum,
    last_daily_run_at, last_weekly_run_at, updated_at
  )
  values (
    1,
    v_compass,
    1,
    greatest(0, coalesce(p_lessons_used, 0)),
    p_checksum,
    case when p_kind = 'daily' then now() else null end,
    case when p_kind = 'weekly' then now() else null end,
    now()
  )
  on conflict (id) do update
    set compass = excluded.compass,
        version = public.sahbi_evolution_compass.version + 1,
        lessons_used = excluded.lessons_used,
        checksum = excluded.checksum,
        last_daily_run_at = case
          when p_kind = 'daily' then now()
          else public.sahbi_evolution_compass.last_daily_run_at
        end,
        last_weekly_run_at = case
          when p_kind = 'weekly' then now()
          else public.sahbi_evolution_compass.last_weekly_run_at
        end,
        updated_at = now()
  returning version into v_version;

  return v_version;
end;
$$;

-- Which cycles are due, from the stored timestamps only (no cron state in the
-- app): the daily pass every 24 h, the weekly merge every 7 days.
create or replace function public.learning_runs_due(
  p_daily_hours int default 24,
  p_weekly_days int default 7
)
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'daily_due', last_daily_run_at is null
      or last_daily_run_at <= now() - make_interval(hours => greatest(1, p_daily_hours)),
    'weekly_due', last_weekly_run_at is null
      or last_weekly_run_at <= now() - make_interval(days => greatest(1, p_weekly_days)),
    'last_daily_run_at', last_daily_run_at,
    'last_weekly_run_at', last_weekly_run_at
  )
  from public.sahbi_evolution_compass
  where id = 1;
$$;

revoke all on table public.sahbi_learning_signals from public;
revoke all on table public.sahbi_distilled_lessons from public;
revoke all on table public.sahbi_evolution_compass from public;
revoke all on function public.learning_signal_add(uuid, text, text, text, text, jsonb, uuid) from public;
revoke all on function public.learning_lessons_upsert(text, text, text, numeric, int) from public;
revoke all on function public.learning_compass_get() from public;
revoke all on function public.learning_compass_set(text, int, text, text) from public;
revoke all on function public.learning_runs_due(int, int) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.sahbi_learning_signals from anon;
    revoke all on table public.sahbi_distilled_lessons from anon;
    revoke all on table public.sahbi_evolution_compass from anon;
    revoke all on function public.learning_signal_add(uuid, text, text, text, text, jsonb, uuid) from anon;
    revoke all on function public.learning_lessons_upsert(text, text, text, numeric, int) from anon;
    revoke all on function public.learning_compass_get() from anon;
    revoke all on function public.learning_compass_set(text, int, text, text) from anon;
    revoke all on function public.learning_runs_due(int, int) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.sahbi_learning_signals from authenticated;
    revoke all on table public.sahbi_distilled_lessons from authenticated;
    revoke all on table public.sahbi_evolution_compass from authenticated;
    revoke all on function public.learning_signal_add(uuid, text, text, text, text, jsonb, uuid) from authenticated;
    revoke all on function public.learning_lessons_upsert(text, text, text, numeric, int) from authenticated;
    revoke all on function public.learning_compass_get() from authenticated;
    revoke all on function public.learning_compass_set(text, int, text, text) from authenticated;
    revoke all on function public.learning_runs_due(int, int) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update on table public.sahbi_learning_signals to service_role;
    grant select, insert, update on table public.sahbi_distilled_lessons to service_role;
    grant select, insert, update on table public.sahbi_evolution_compass to service_role;
    grant execute on function public.learning_signal_add(uuid, text, text, text, text, jsonb, uuid) to service_role;
    grant execute on function public.learning_lessons_upsert(text, text, text, numeric, int) to service_role;
    grant execute on function public.learning_compass_get() to service_role;
    grant execute on function public.learning_compass_set(text, int, text, text) to service_role;
    grant execute on function public.learning_runs_due(int, int) to service_role;
  end if;
end;
$$;
