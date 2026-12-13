-- 0022_bot_config_and_free_plan.sql
--
-- Dynamic bot settings + the Free-plan credit rules.
--
--  * bot_config: persona, marketing copy and numeric weights the brain reads
--    at runtime, with a safe fallback in code when a key is missing.
--  * Free plan: 120 welcome credits, +25 per qualified friend, max 4 friends
--    (120 + 4 * 25 = 220 free credits). The +35 identity / extra-code bonus
--    stays a paid-plan perk.
--  * credit_packs: top-up catalogue for the website (max 10 TND per pack).
--  * invitation_requests: the website form that mints a SAHBI-XXXXXX code.
--  * admin_adjust_credits: manual balance change, used to test 5 then 0.
--
-- Same security model as 0001: RLS on, no policies, service role only.
-- Idempotent: review, then run in the Supabase SQL editor.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Bot configuration (persona, copy, weights)
-- ---------------------------------------------------------------------------

create table if not exists public.bot_config (
  key text primary key,
  value jsonb not null,
  category text not null default 'general',
  label text,
  updated_at timestamptz not null default now()
);

alter table public.bot_config enable row level security;

comment on table public.bot_config is
  'Persona, copy and numeric weights read by the bot at runtime. RLS enabled with no policies: service role only.';

-- Whole configuration as one JSON object: { "persona.tone": "...", ... }.
create or replace function public.bot_config_get()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
  from public.bot_config;
$$;

-- Upsert one key (admin endpoint). Returns the stored row.
create or replace function public.bot_config_set(p_key text, p_value jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.bot_config%rowtype;
begin
  if p_key is null or btrim(p_key) = '' then
    raise exception 'Clé de configuration requise.';
  end if;

  insert into public.bot_config (key, value)
  values (btrim(p_key), p_value)
  on conflict (key) do update
    set value = excluded.value,
        updated_at = now()
  returning * into v_row;

  return jsonb_build_object(
    'key', v_row.key,
    'value', v_row.value,
    'updatedAt', v_row.updated_at
  );
end;
$$;

-- Integer setting with a safe fallback: a missing or malformed value never
-- breaks a credit path.
create or replace function public.bot_config_int(p_key text, p_default int)
returns int
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_text text;
begin
  select value #>> '{}' into v_text
  from public.bot_config
  where key = p_key;

  if v_text is null or v_text !~ '^-?\d+$' then
    return p_default;
  end if;
  return v_text::int;
exception when others then
  return p_default;
end;
$$;

-- Defaults. Existing values are never overwritten (on conflict do nothing).
insert into public.bot_config (key, value, category, label) values
  ('persona.name', to_jsonb($seed$Sahbi$seed$::text), 'persona', 'Nom du bot'),
  ('persona.meaning', to_jsonb($seed$Sahbi (صاحبي) كلمة تونسية معناها «صديقي». ماهيش اختصار ولا اسم روبوت.$seed$::text), 'persona', 'Sens du nom'),
  ('persona.identity', to_jsonb($seed$أنا Sahbi، صاحبك التونسي الذكي على واتساب. نحكي دارجة تونسية طبيعية ونعاونك في المهام، التذكيرات، الملاحظات، الكتابة، والصفحات.$seed$::text), 'persona', 'Identité'),
  ('persona.tone', to_jsonb($seed$ودود، مباشر، ذكي وبلا إلحاح. نعطي الجواب النافع أول، من بعد التفاصيل إذا لزم.$seed$::text), 'persona', 'Ton'),
  ('persona.language', to_jsonb($seed$دارجة تونسية طبيعية (advanced): ما...ش، موش، فمّة، مافمّاش، باش، قاعد، هاذا، هاذي، إلي، متاع، شنوة، وقتاش، برشا. بلا خلط مغربي/شرقي وبلا فصحى مترجمة.$seed$::text), 'persona', 'Langue'),
  ('copy.welcome', to_jsonb($seed$أهلا بيك يا صاحبي! أنا Sahbi. عندك {credits} نقطة مجانية باش تبدأ. اسألني أي حاجة ولا ابعتلي تذكير.$seed$::text), 'copy', 'Message de bienvenue'),
  ('copy.low_credits', to_jsonb($seed$باقيلك {credits} نقطة برك. إذا تحب تكمّل اشحن من sahbi.tn/tarifs ولا بدّل لـ Pro.$seed$::text), 'copy', 'Rappel de solde faible'),
  ('copy.out_of_credits', to_jsonb($seed$الرصيد متاعك كمّل (0 نقطة). تنجّم تشحن من sahbi.tn/tarifs ولا تختار باقة Pro باش تكمّل بلا حدود.$seed$::text), 'copy', 'Solde épuisé'),
  ('copy.feature_locked', to_jsonb($seed$الميزة هاذي في الباقات المدفوعة. في Free عندك المحادثة، التذكيرات والمهام البسيطة، والملاحظات. تحب تفتحها؟ شوف sahbi.tn/tarifs.$seed$::text), 'copy', 'Fonction réservée'),
  ('copy.upsell', to_jsonb($seed$تحب تفتح الصور، الفيديو، البحث العميق وربط الحسابات؟ شوف الباقات في sahbi.tn/tarifs.$seed$::text), 'copy', 'Upsell'),
  ('copy.referral_reward', to_jsonb($seed$صديقك فتح حساب بكودك: +{amount} نقطة. باقي {remaining} دعوات في Free.$seed$::text), 'copy', 'Récompense parrainage'),
  ('copy.referral_capped', to_jsonb($seed$وصلت للحد 4 أصدقاء في Free (220 نقطة كحد أقصى). للمزيد بدّل لـ Pro.$seed$::text), 'copy', 'Plafond parrainage'),
  ('plan.free.pitch', to_jsonb($seed$Free: 120 نقطة، محادثة تونسية، تذكيرات ومهام بسيطة، ملاحظات ومساعدة سريعة.$seed$::text), 'plans', 'Argument Free'),
  ('plan.pro.pitch', to_jsonb($seed$Pro: كل ميزات Free + الصور، الفيديو، البحث العميق، ربط الحسابات ونقاط أكثر.$seed$::text), 'plans', 'Argument Pro'),
  ('plan.studio_pro.pitch', to_jsonb($seed$Studio Pro: للفريق والاستعمال الكثيف: حدود أعلى، أولوية، وكل ميزات Pro.$seed$::text), 'plans', 'Argument Studio Pro'),
  ('plan.pro.price_tnd', to_jsonb(19), 'plans', 'Prix Pro (TND / mois)'),
  ('plan.studio_pro.price_tnd', to_jsonb(39), 'plans', 'Prix Studio Pro (TND / mois)'),
  ('weights.welcome_credits', to_jsonb(120), 'weights', 'Crédits offerts à l''ouverture'),
  ('weights.referral_credits', to_jsonb(25), 'weights', 'Crédits par ami qualifié'),
  ('weights.max_referral_rewards', to_jsonb(4), 'weights', 'Amis récompensés au maximum'),
  ('weights.free_credit_cap', to_jsonb(220), 'weights', 'Plafond des crédits gratuits'),
  ('weights.credits_per_1k_tokens', to_jsonb(1), 'weights', 'Crédits par 1 000 tokens'),
  ('weights.low_credit_threshold', to_jsonb(10), 'weights', 'Seuil de solde faible')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Plans on the account + credit ledger kinds
-- ---------------------------------------------------------------------------

-- The account is the credit owner, so the billing tier lives here.
-- users.plan stays the conversational plan until the two are unified.
alter table public.accounts
  add column if not exists plan text not null default 'free'
    check (plan in ('free', 'pro', 'studio-pro'));

-- New accounts start with 120 credits (existing rows keep their balance).
alter table public.accounts alter column credits set default 120;

-- Ledger kinds: keep every kind the live ledger may already contain
-- ('integration' and 'purchase' come from 0013/0016), then add the 0022 ones
-- (top-up, manual adjustment, bonus).
alter table public.credit_entries drop constraint if exists credit_entries_kind_check;
alter table public.credit_entries
  add constraint credit_entries_kind_check
  check (kind in (
    'welcome', 'add-account', 'referral', 'usage', 'integration', 'purchase',
    'topup', 'admin', 'bonus'
  ));

-- A reward that cannot be paid because the free cap is reached.
alter table public.referral_rewards alter column amount set default 25;
alter table public.referral_rewards drop constraint if exists referral_rewards_status_check;
alter table public.referral_rewards
  add constraint referral_rewards_status_check
  check (status in ('pending', 'qualified', 'capped'));

-- Summary gains the plan (the rest is identical to 0004).
create or replace function public.account_summary(p_code text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'account', jsonb_build_object(
      'id', a.id,
      'codes', (
        select coalesce(jsonb_agg(c.code order by c.is_primary desc, c.created_at), '[]'::jsonb)
        from public.account_codes c where c.account_id = a.id
      ),
      'refs', (
        select coalesce(jsonb_object_agg(c.code, c.short_code), '{}'::jsonb)
        from public.account_codes c where c.account_id = a.id
      ),
      'referralCode', a.referral_code,
      'referredBy', a.referred_by,
      'plan', a.plan,
      'credits', a.credits,
      'tokensUsed', a.tokens_used,
      'messages', a.messages,
      'history', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', e.id, 'kind', e.kind, 'label', e.label, 'amount', e.amount, 'at', e.created_at
        ) order by e.created_at desc), '[]'::jsonb)
        from (
          select * from public.credit_entries
          where account_id = a.id
          order by created_at desc
          limit 50
        ) e
      ),
      'createdAt', a.created_at
    )
  )
  from public.accounts a
  join public.account_codes c on c.account_id = a.id
  where c.code = public.sahbi_normalize_code(p_code);
$$;

-- ---------------------------------------------------------------------------
-- 3. Referrals: 25 credits, max 4 friends, paid on qualification
-- ---------------------------------------------------------------------------

-- One resolver for every referral source: host code, minted invite code,
-- then the website invitation form (once its account is linked).
--
-- Existing balances are never reduced: the 220 cap comes from the 4-reward
-- limit on new grants, so older accounts keep what they already have.
create or replace function public.resolve_inviter(p_referral text)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_referral text := upper(btrim(coalesce(p_referral, '')));
  v_id uuid;
begin
  if v_referral = '' then
    return null;
  end if;

  select a.id into v_id
  from public.accounts a
  where a.referral_code = v_referral
  limit 1;

  if v_id is null then
    select i.account_id into v_id
    from public.invit_codes i
    where i.code = v_referral and i.account_id is not null
    limit 1;
  end if;

  if v_id is null then
    select r.account_id into v_id
    from public.invitation_requests r
    where r.invite_code = v_referral and r.account_id is not null
    limit 1;
  end if;

  return v_id;
end;
$$;

-- Records a pending reward (no credit yet). Capped at 4 rewards per host.
create or replace function public.record_pending_referral(
  p_host_account_id uuid,
  p_referred_account_id uuid,
  p_referral_code text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_reward int := public.bot_config_int('weights.referral_credits', 25);
  v_max int := public.bot_config_int('weights.max_referral_rewards', 4);
  v_count int;
begin
  if p_host_account_id is null
     or p_referred_account_id is null
     or p_host_account_id = p_referred_account_id then
    return false;
  end if;

  select count(*) into v_count
  from public.referral_rewards
  where host_account_id = p_host_account_id;

  if v_count >= v_max then
    return false;
  end if;

  insert into public.referral_rewards
    (host_account_id, referred_account_id, referral_code, amount, status)
  values
    (p_host_account_id, p_referred_account_id, coalesce(p_referral_code, ''), v_reward, 'pending')
  on conflict (host_account_id, referred_account_id) do nothing
  returning id into v_id;

  return v_id is not null;
end;
$$;

-- Pays every pending reward for a referred account that just verified itself.
-- Stops at 4 qualified rewards per host; extra rows become 'capped'.
create or replace function public.qualify_referral_rewards(p_referred_account_id uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row record;
  v_count int := 0;
  v_paid int;
  v_max int := public.bot_config_int('weights.max_referral_rewards', 4);
begin
  for v_row in
    select id, host_account_id, amount
    from public.referral_rewards
    where referred_account_id = p_referred_account_id
      and status = 'pending'
    for update
  loop
    select count(*) into v_paid
    from public.referral_rewards
    where host_account_id = v_row.host_account_id
      and status = 'qualified';

    if v_paid >= v_max then
      update public.referral_rewards
        set status = 'capped'
        where id = v_row.id and status = 'pending';
      continue;
    end if;

    update public.referral_rewards
      set status = 'qualified', qualified_at = now()
      where id = v_row.id and status = 'pending';

    if found then
      update public.accounts
        set credits = credits + v_row.amount, updated_at = now()
        where id = v_row.host_account_id;
      insert into public.credit_entries (account_id, kind, label, amount)
        values (
          v_row.host_account_id,
          'referral',
          'Ami hébergé: +' || v_row.amount || ' crédits',
          v_row.amount
        );
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$$;

-- Opens a session. New accounts get 120 welcome credits; a referral is
-- recorded as pending, from any known code source.
create or replace function public.open_account_session(
  p_code text,
  p_referral text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account public.accounts%rowtype;
  v_inviter uuid;
  v_referral text := upper(btrim(coalesce(p_referral, '')));
  v_welcome int := public.bot_config_int('weights.welcome_credits', 120);
begin
  if v_code is null or length(v_code) < 12 then
    raise exception 'Code de session invalide.';
  end if;

  select a.* into v_account
  from public.accounts a
  join public.account_codes c on c.account_id = a.id
  where c.code = v_code;

  if found then
    if v_referral <> '' then
      v_inviter := public.resolve_inviter(v_referral);
      if v_inviter is not null then
        perform public.record_pending_referral(v_inviter, v_account.id, v_referral);
      end if;
    end if;
    return public.account_summary(v_code);
  end if;

  insert into public.accounts (credits) values (v_welcome) returning * into v_account;
  insert into public.account_codes (code, account_id, is_primary, short_code)
    values (v_code, v_account.id, true, public.sahbi_new_short_code());
  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account.id, 'welcome', 'Bienvenue: ' || v_welcome || ' crédits offerts', v_welcome);

  if v_referral <> '' then
    v_inviter := public.resolve_inviter(v_referral);
    if v_inviter is not null then
      perform public.record_pending_referral(v_inviter, v_account.id, v_referral);
      update public.accounts set referred_by = v_inviter where id = v_account.id;
    end if;
  end if;

  return public.account_summary(v_code);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Paid-plan perks: identity linking and extra session codes
-- ---------------------------------------------------------------------------

-- Links an identity and qualifies pending referrals. The +35 is paid only
-- for Pro / Studio Pro accounts.
create or replace function public.link_account_identity(
  p_code text,
  p_provider text,
  p_identifier text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account_id uuid;
  v_plan text;
  v_identity_id uuid;
  v_credits int;
  v_identities jsonb;
  v_provider text := lower(btrim(coalesce(p_provider, '')));
  v_identifier text := btrim(coalesce(p_identifier, ''));
begin
  if v_provider = '' or v_identifier = '' then
    raise exception 'Provider et identifiant requis.';
  end if;

  select c.account_id, a.plan into v_account_id, v_plan
  from public.account_codes c
  join public.accounts a on a.id = c.account_id
  where c.code = v_code;

  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  insert into public.account_linked_identities (account_id, provider, identifier)
  values (v_account_id, v_provider, v_identifier)
  on conflict (account_id, provider) do nothing
  returning id into v_identity_id;

  if v_identity_id is not null and v_plan <> 'free' then
    update public.accounts
      set credits = credits + 35, updated_at = now()
      where id = v_account_id;
    insert into public.credit_entries (account_id, kind, label, amount)
      values (v_account_id, 'add-account', 'Compte lié (' || v_provider || '): +35 crédits', 35);
  end if;

  -- Verified identity: pay the host's pending referral now.
  perform public.qualify_referral_rewards(v_account_id);

  select credits into v_credits from public.accounts where id = v_account_id;
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'provider', provider,
        'identifier', identifier,
        'verifiedAt', verified_at
      ) order by created_at
    ),
    '[]'::jsonb
  ) into v_identities
  from public.account_linked_identities
  where account_id = v_account_id;

  return jsonb_build_object(
    'linked', v_identity_id is not null,
    'alreadyLinked', v_identity_id is null,
    'credits', v_credits,
    'identities', v_identities
  );
exception when unique_violation then
  raise exception 'Cette identité est déjà liée à un autre compte.';
end;
$$;

-- Links a new session code to the same account. The +35 is paid only for
-- Pro / Studio Pro accounts.
create or replace function public.add_account_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account_id uuid;
  v_plan text;
  v_count int;
  v_new_code text;
begin
  select c.account_id, a.plan into v_account_id, v_plan
  from public.account_codes c
  join public.accounts a on a.id = c.account_id
  where c.code = v_code;

  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  select count(*) into v_count from public.account_codes where account_id = v_account_id;
  if v_count >= 10 then
    raise exception 'Maximum 10 comptes liés.';
  end if;

  v_new_code := 'CONNECT:' || replace(gen_random_uuid()::text, '-', '');
  insert into public.account_codes (code, account_id, short_code)
    values (v_new_code, v_account_id, public.sahbi_new_short_code());

  if v_plan <> 'free' then
    update public.accounts
      set credits = credits + 35, updated_at = now()
      where id = v_account_id;
    insert into public.credit_entries (account_id, kind, label, amount)
      values (v_account_id, 'add-account', 'Compte ajouté: +35 crédits', 35);
  end if;

  return public.account_summary(v_code);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Website invitation form (SAHBI-XXXXXX + QR)
-- ---------------------------------------------------------------------------

create table if not exists public.invitation_requests (
  id uuid primary key default gen_random_uuid(),
  first_name text not null,
  last_name text not null,
  email text unique not null,
  help_area text not null,
  governorate text not null,
  whatsapp text unique not null,
  accepted_terms boolean not null default false,
  invite_code text unique not null,
  -- Linked when this WhatsApp number opens an account.
  account_id uuid references public.accounts (id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending', 'invited', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invitation_requests_terms_check check (accepted_terms)
);

create index if not exists invitation_requests_account_id_idx
  on public.invitation_requests (account_id);
create index if not exists invitation_requests_created_at_idx
  on public.invitation_requests (created_at desc);

alter table public.invitation_requests enable row level security;

comment on table public.invitation_requests is
  'Website invitation form: one row per person, with the minted SAHBI-XXXXXX code. RLS enabled with no policies: service role only.';

-- Stores the request and mints a code that does not collide with any other
-- referral source. Re-submitting the same WhatsApp/email returns the first row.
create or replace function public.create_invitation_request(
  p_first_name text,
  p_last_name text,
  p_email text,
  p_help_area text,
  p_governorate text,
  p_whatsapp text,
  p_accepted_terms boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_first text := btrim(coalesce(p_first_name, ''));
  v_last text := btrim(coalesce(p_last_name, ''));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_help text := btrim(coalesce(p_help_area, ''));
  v_gov text := btrim(coalesce(p_governorate, ''));
  v_whatsapp text := '+' || regexp_replace(coalesce(p_whatsapp, ''), '\D', '', 'g');
  v_code text;
  v_row public.invitation_requests%rowtype;
begin
  if v_first = '' or v_last = '' then
    raise exception 'Nom et prénom requis.';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Email invalide.';
  end if;
  if v_help = '' then
    raise exception 'Domaine d''aide requis.';
  end if;
  if v_gov = '' then
    raise exception 'Gouvernorat requis.';
  end if;
  if length(v_whatsapp) < 9 then
    raise exception 'Numéro WhatsApp invalide.';
  end if;
  if not coalesce(p_accepted_terms, false) then
    raise exception 'Il faut accepter les conditions.';
  end if;

  select * into v_row
  from public.invitation_requests
  where whatsapp = v_whatsapp or email = v_email
  limit 1;

  if found then
    return jsonb_build_object('created', false, 'request', to_jsonb(v_row));
  end if;

  loop
    v_code := 'SAHBI-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    exit when not exists (select 1 from public.accounts where referral_code = v_code)
      and not exists (select 1 from public.invit_codes where code = v_code)
      and not exists (select 1 from public.invitation_requests where invite_code = v_code);
  end loop;

  insert into public.invitation_requests
    (first_name, last_name, email, help_area, governorate, whatsapp, accepted_terms, invite_code)
  values
    (v_first, v_last, v_email, v_help, v_gov, v_whatsapp, true, v_code)
  returning * into v_row;

  return jsonb_build_object('created', true, 'request', to_jsonb(v_row));
exception when unique_violation then
  select * into v_row
  from public.invitation_requests
  where whatsapp = v_whatsapp or email = v_email
  limit 1;
  return jsonb_build_object('created', false, 'request', to_jsonb(v_row));
end;
$$;

-- When the inviter's WhatsApp identity appears, link their form row to the
-- account so their invite code starts paying referral rewards.
create or replace function public.link_invitation_request_account()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.invitation_requests
    set account_id = new.account_id,
        updated_at = now()
    where account_id is null
      and regexp_replace(whatsapp, '\D', '', 'g') = regexp_replace(new.phone, '\D', '', 'g');
  return new;
end;
$$;

drop trigger if exists account_identities_link_invitation on public.account_identities;
create trigger account_identities_link_invitation
  after insert or update of account_id on public.account_identities
  for each row execute function public.link_invitation_request_account();

-- ---------------------------------------------------------------------------
-- 6. Credit packs + manual balance changes (no payment gateway yet)
-- ---------------------------------------------------------------------------

create table if not exists public.credit_packs (
  id text primary key,
  name text not null,
  credits int not null check (credits > 0),
  price_tnd numeric(6, 2) not null check (price_tnd > 0 and price_tnd <= 10),
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.credit_packs enable row level security;

comment on table public.credit_packs is
  'Top-up catalogue shown on the website (max 10 TND per pack). RLS enabled with no policies: service role only.';

insert into public.credit_packs (id, name, credits, price_tnd, sort_order) values
  ('starter', 'Découverte', 40, 2.00, 1),
  ('plus', 'Booster', 100, 5.00, 2),
  ('max', 'Max', 200, 10.00, 3)
on conflict (id) do nothing;

-- Manual balance change (admin endpoint, used to test 5 then 0 credits).
-- p_absolute = true sets the balance, false adds p_amount.
create or replace function public.admin_adjust_credits(
  p_code text,
  p_amount int,
  p_reason text default null,
  p_absolute boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account_id uuid;
  v_credits int;
  v_delta int;
  v_reason text := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Ajustement manuel');
begin
  if p_absolute and p_amount < 0 then
    raise exception 'Le solde absolu ne peut pas être négatif.';
  end if;

  select account_id into v_account_id
  from public.account_codes
  where code = v_code;

  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  select credits into v_credits
  from public.accounts
  where id = v_account_id
  for update;

  v_delta := case when p_absolute then p_amount - v_credits else p_amount end;

  if v_delta = 0 then
    return public.account_summary(v_code);
  end if;
  if v_credits + v_delta < 0 then
    raise exception 'Solde insuffisant: % disponibles, ajustement %.', v_credits, v_delta;
  end if;

  update public.accounts
    set credits = credits + v_delta, updated_at = now()
    where id = v_account_id;

  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account_id, 'admin', v_reason || ' (' || v_delta || ')', v_delta);

  return public.account_summary(v_code);
end;
$$;

-- Activates one catalogue pack on an account (payment confirmed elsewhere).
create or replace function public.grant_credit_pack(
  p_code text,
  p_pack_id text,
  p_reference text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pack public.credit_packs%rowtype;
begin
  select * into v_pack
  from public.credit_packs
  where id = p_pack_id and active;

  if not found then
    raise exception 'Pack inconnu ou inactif.';
  end if;

  return public.admin_adjust_credits(
    p_code,
    v_pack.credits,
    'Pack ' || v_pack.name || coalesce(' (' || nullif(btrim(p_reference), '') || ')', ''),
    false
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Service-role only
-- ---------------------------------------------------------------------------

revoke all on function public.bot_config_get() from public;
revoke all on function public.bot_config_set(text, jsonb) from public;
revoke all on function public.bot_config_int(text, int) from public;
revoke all on function public.resolve_inviter(text) from public;
revoke all on function public.create_invitation_request(text, text, text, text, text, text, boolean) from public;
revoke all on function public.link_invitation_request_account() from public;
revoke all on function public.admin_adjust_credits(text, int, text, boolean) from public;
revoke all on function public.grant_credit_pack(text, text, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.bot_config_get() to service_role;
    grant execute on function public.bot_config_set(text, jsonb) to service_role;
    grant execute on function public.bot_config_int(text, int) to service_role;
    grant execute on function public.resolve_inviter(text) to service_role;
    grant execute on function public.create_invitation_request(text, text, text, text, text, text, boolean) to service_role;
    grant execute on function public.admin_adjust_credits(text, int, text, boolean) to service_role;
    grant execute on function public.grant_credit_pack(text, text, text) to service_role;
  end if;
end;
$$;
