-- 0029_final_credit_equation.sql
--
-- Final public equation: 200 welcome credits + 25 per active referral
-- (4 max) = 300. Internally 1 credit = 2 500 tokens, so short chats cost a
-- fraction of a credit while heavy tasks (documents, pages) cost by size.
-- Image generation keeps its fixed cost (2 standard / 5 HD, in the app).
--
--  * accounts.credits default 200 (existing balances are untouched).
--  * bot_config weights/copy updated.
--  * record_token_usage() divides by 2 500 instead of 1 000.
--
-- Same security model as 0001. Idempotent: run in the Supabase SQL editor.

alter table public.accounts alter column credits set default 200;

update public.bot_config
  set value = to_jsonb(200), updated_at = now()
  where key = 'weights.welcome_credits';

update public.bot_config
  set value = to_jsonb(300), updated_at = now()
  where key = 'weights.free_credit_cap';

-- Token count is internal: users only ever see credits.
delete from public.bot_config where key = 'weights.credits_per_1k_tokens';

insert into public.bot_config (key, value, category, label)
values ('weights.tokens_per_credit', to_jsonb(2500), 'weights', 'Tokens par crédit (interne)')
on conflict (key) do update
  set value = excluded.value, updated_at = now();

update public.bot_config
  set value = to_jsonb($copy$Free: 200 نقطة، محادثة تونسية، تذكيرات ومهام بسيطة، ملاحظات، قراءة الصور والوثائق والصوت، صور عادية وصفحات تفاعلية.$copy$::text),
      updated_at = now()
  where key = 'plan.free.pitch';

update public.bot_config
  set value = to_jsonb($copy$وصلت للحد 4 أصدقاء في Free (300 نقطة كحد أقصى). للمزيد بدّل لـ Pro.$copy$::text),
      updated_at = now()
  where key = 'copy.referral_capped';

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
  -- 1 credit = 2 500 tokens (never shown to users).
  v_cost int := greatest(1, ceil(greatest(p_tokens, 1) / 2500.0)::int);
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

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.record_token_usage(text, int, text) to service_role;
  end if;
end;
$$;
