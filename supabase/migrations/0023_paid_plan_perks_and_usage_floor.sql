-- 0023_paid_plan_perks_and_usage_floor.sql
--
-- Follow-up to 0022 (already applied):
--  * link_account_integration: external app linking and its +35 bonus are
--    paid-plan perks (Pro / Studio Pro), like link_account_identity.
--  * add_account_code: extra session codes are paid-plan perks too.
--  * record_token_usage: charges at most the remaining balance instead of
--    raising and leaving a "1 credit forever" account when the last turn
--    costs more than what is left.
--  * bot_config: current prices (Pro 49 / 70 / 700, Studio 100 / 140 / 1400).
--
-- Same security model as 0001: RLS on, no policies, service role only.
-- Idempotent: review, then run in the Supabase SQL editor.

-- ---------------------------------------------------------------------------
-- 1. External app linking is paid-only
-- ---------------------------------------------------------------------------

create or replace function public.link_account_integration(
  p_code text,
  p_provider text,
  p_subject text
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
  v_provider text := lower(btrim(coalesce(p_provider, '')));
  v_subject text := btrim(coalesce(p_subject, ''));
  v_existing boolean;
begin
  if v_provider not in (
       'gmail', 'github', 'outlook', 'notion',
       'canva', 'slack', 'google_calendar', 'google_drive'
     )
     or v_subject = '' then
    raise exception 'Intégration invalide.';
  end if;

  select c.account_id, a.plan into v_account_id, v_plan
  from public.account_codes c
  join public.accounts a on a.id = c.account_id
  where c.code = v_code;

  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  if v_plan = 'free' then
    raise exception 'Les intégrations externes sont réservées aux plans Pro et Studio Pro.';
  end if;

  -- Same provider subject already bound to another account: refuse.
  if exists (
    select 1 from public.user_integrations
    where provider = v_provider
      and provider_subject = v_subject
      and account_id <> v_account_id
  ) then
    raise exception 'Ce compte externe est déjà lié à un autre compte.';
  end if;

  select exists (
    select 1 from public.user_integrations
    where account_id = v_account_id and provider = v_provider
  ) into v_existing;

  if not v_existing then
    insert into public.user_integrations (account_id, provider, provider_subject)
    values (v_account_id, v_provider, v_subject);

    insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account_id, 'integration', 'Intégration liée: +35 crédits', 35);
    update public.accounts
    set credits = credits + 35, updated_at = now()
    where id = v_account_id;
  end if;

  return public.account_summary(v_code);
end;
$$;

revoke all on function public.link_account_integration(text, text, text) from public;

-- ---------------------------------------------------------------------------
-- 2. Extra session codes are paid-only
-- ---------------------------------------------------------------------------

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

  if v_plan = 'free' then
    raise exception 'Les sessions supplémentaires sont réservées aux plans Pro et Studio Pro.';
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

revoke all on function public.add_account_code(text) from public;

-- ---------------------------------------------------------------------------
-- 3. Usage can never leave a stuck positive balance
-- ---------------------------------------------------------------------------

create or replace function public.record_token_usage(
  p_code text,
  p_tokens int,
  p_label text default 'Échange Sahbi'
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
  v_cost int := greatest(1, ceil(greatest(p_tokens, 1) / 1000.0)::int);
  v_charge int;
begin
  select account_id into v_account_id from public.account_codes where code = v_code;
  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  select credits into v_credits from public.accounts where id = v_account_id for update;
  if v_credits < 1 then
    raise exception 'Solde épuisé: aucun crédit disponible.';
  end if;

  -- The last turn may cost more than what is left: charge the balance and
  -- land exactly on 0 instead of failing and keeping the leftover forever.
  v_charge := least(v_cost, v_credits);

  update public.accounts
    set credits = credits - v_charge,
        tokens_used = tokens_used + greatest(p_tokens, 1),
        messages = messages + 1,
        updated_at = now()
    where id = v_account_id;
  insert into public.credit_entries (account_id, kind, label, amount)
    values (
      v_account_id,
      'usage',
      p_label || ': ' || greatest(p_tokens, 1) || ' tokens',
      -v_charge
    );

  return public.account_summary(v_code);
end;
$$;

revoke all on function public.record_token_usage(text, int, text) from public;

-- ---------------------------------------------------------------------------
-- 4. Current plan prices in bot_config
-- ---------------------------------------------------------------------------

update public.bot_config
  set value = to_jsonb(70), updated_at = now()
  where key = 'plan.pro.price_tnd' and value = to_jsonb(19);

update public.bot_config
  set value = to_jsonb(140), updated_at = now()
  where key = 'plan.studio_pro.price_tnd' and value = to_jsonb(39);

insert into public.bot_config (key, value, category, label) values
  ('plan.pro.first_month_tnd', to_jsonb(49), 'plans', 'Prix 1er mois Pro (TND)'),
  ('plan.pro.yearly_tnd', to_jsonb(700), 'plans', 'Prix annuel Pro (TND)'),
  ('plan.studio_pro.first_month_tnd', to_jsonb(100), 'plans', 'Prix 1er mois Studio Pro (TND)'),
  ('plan.studio_pro.yearly_tnd', to_jsonb(1400), 'plans', 'Prix annuel Studio Pro (TND)')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 5. Service-role only
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.link_account_integration(text, text, text) to service_role;
    grant execute on function public.add_account_code(text) to service_role;
    grant execute on function public.record_token_usage(text, int, text) to service_role;
  end if;
end;
$$;
