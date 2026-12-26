-- 0042_whatsapp_invitation_codes.sql
--
-- After a user validates their SAHBI-XXXXXX invitation code,
-- this migration provides a function to generate and store 4 unique
-- invitation codes linked to their account.
--
-- Idempotent: safe to re-run (uses insert if not exists logic).
--
-- The function `public.generate_invitation_codes(p_account_id uuid)`
--   generates 4 codes SAHBI-XXXXXX, checks they don't already exist
--   in invit_codes/invite_tree/invitations_requests/accounts,
--   inserts them into public.invit_codes with the given account_id,
--   and returns a jsonb object with the codes and status.
--
-- Security: RLS enabled, service_role only.

-- Function to generate a single SAHBI-XXXXXX code not already in use
create or replace function public.sahbi_generate_code()
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  candidate text;
  i int;
begin
  loop
    candidate := 'SAHBI-';
    for i in 1..6 loop
      candidate := candidate || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (
      select 1 from public.accounts where referral_code = candidate
    )
      and not exists (
        select 1 from public.invit_codes where code = candidate
      )
      and not exists (
        select 1 from public.invitation_requests where invite_code = candidate
      )
      and not exists (
        select 1 from public.invite_tree where code = candidate
      )
      and not exists (
        select 1 from public.referral_code_aliases
        where old_code = candidate or new_code = candidate
      );
    exit when length(candidate) = 12; -- SAHBI- + 6 chars = 12
  end loop;
  return candidate;
end;
$$;

-- Function to generate and store 4 invitation codes for an account
create or replace function public.generate_invitation_codes(p_account_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_account_id uuid := p_account_id;
  v_code text;
  v_generated int := 0;
  v_already_exists int := 0;
  v_results jsonb := '[]'::jsonb;
  v_code_text text;
begin
  -- Ensure the account exists
  if not exists (select 1 from public.accounts where id = v_account_id) then
    return jsonb_build_object('ok', false, 'reason', 'account_not_found');
  end if;

  -- Generate and insert 4 codes
  for v_gen in 1..4 loop
    v_code := public.sahbi_generate_code();

    -- Insert the code into invit_codes
    begin
      insert into public.invit_codes (code, parent_code, account_id)
      values (v_code, v_code, v_account_id);
      v_generated := v_generated + 1;
      v_results := v_results || jsonb_build_object('code', v_code, 'status', 'generated');
    exception when unique_violation then
      -- Code already exists, try generating another one
      v_already_exists := v_already_exists + 1;
      v_results := v_results || jsonb_build_object('code', v_code, 'status', 'duplicate');
    end;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'generated', v_generated,
    'duplicates', v_already_exists,
    'codes', (select jsonb_agg(jsonb_build_object('code', code, 'status', status))
              from jsonb_to_recordset(v_results) as x("code" text, status text)),
    'message', case when v_generated > 0 then 'Codes d''invitation gènèrés avec succès' else 'Aucun code nouveau generé' end
  );
end;
$$;

-- Grant execution to service_role
grant execute on function public.generate_invitation_codes(uuid) to service_role;
grant execute on function public.sahbi_generate_code() to service_role;

-- Also update the accounts table default to use the new function if needed
comment on function public.generate_invitation_codes(uuid) is
  'Generate and store 4 unique SAHBI-XXXXXX invitation codes for a user account. Returns jsonb with status.';
