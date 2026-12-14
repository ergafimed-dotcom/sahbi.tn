-- 0028_media_free_and_image_charge.sql
--
--  * Free reads what the user sends (image, PDF, text, voice): no feature gate.
--  * Standard images stay Free and now cost a fixed number of credits;
--    HD images are a Pro / Studio Pro perk.
--  * charge_account(): fixed-cost debit used by image generation.
--  * bot_config copy now describes the real Free / paid split.
--
-- Same security model as 0001: RLS on, no policies, service role only.
-- Idempotent: review, then run in the Supabase SQL editor.

create or replace function public.charge_account(
  p_code text,
  p_credits int,
  p_label text default 'Service Sahbi'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := public.sahbi_normalize_code(p_code);
  v_account_id uuid;
  v_balance int;
  v_charge int;
begin
  if p_credits is null or p_credits <= 0 then
    raise exception 'Montant invalide.';
  end if;

  select account_id into v_account_id from public.account_codes where code = v_code;
  if v_account_id is null then
    raise exception 'Code de session inconnu.';
  end if;

  select credits into v_balance from public.accounts where id = v_account_id for update;
  if v_balance < 1 then
    raise exception 'Solde épuisé: aucun crédit disponible.';
  end if;

  -- The last charge lands exactly on 0 instead of failing.
  v_charge := least(p_credits, v_balance);
  update public.accounts
    set credits = credits - v_charge, updated_at = now()
    where id = v_account_id;
  insert into public.credit_entries (account_id, kind, label, amount)
    values (v_account_id, 'usage', p_label || ': -' || v_charge || ' crédits', -v_charge);

  return public.account_summary(v_code);
end;
$$;

revoke all on function public.charge_account(text, int, text) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.charge_account(text, int, text) to service_role;
  end if;
end;
$$;

-- Accurate Free / paid copy (the old text implied media reading was paid).
update public.bot_config
  set value = to_jsonb($copy$الميزة هاذي في الباقات المدفوعة (Pro / Studio Pro). في Free عندك المحادثة، التذكيرات والمهام البسيطة، الملاحظات، قراءة الصور والوثائق والصوت، الصور العادية، والصفحات التفاعلية. تحب تفتحها؟ شوف sahbi.tn/tarifs.$copy$::text),
      updated_at = now()
  where key = 'copy.feature_locked';

update public.bot_config
  set value = to_jsonb($copy$Free: 120 نقطة، محادثة تونسية، تذكيرات ومهام بسيطة، ملاحظات، قراءة الصور والوثائق والصوت، صور عادية وصفحات تفاعلية.$copy$::text),
      updated_at = now()
  where key = 'plan.free.pitch';

update public.bot_config
  set value = to_jsonb($copy$Pro: كل ميزات Free + الصور HD، الفيديو، البحث العميق، ربط الحسابات ونقاط أكثر.$copy$::text),
      updated_at = now()
  where key = 'plan.pro.pitch';
