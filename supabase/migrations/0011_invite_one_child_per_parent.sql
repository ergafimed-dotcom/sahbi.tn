-- One parent -> one child, enforced by the database itself.
--
-- Test mints from the first (always-new) function version left several
-- children for the same parent_code. Keep only the earliest child per
-- parent, then add the unique constraint so the race is impossible:
-- the mint-invit function catches the constraint and returns the
-- already-stored child instead.

with ranked as (
  select
    id,
    row_number() over (
      partition by parent_code
      order by created_at asc, id asc
    ) as rn
  from public.invit_codes
)
delete from public.invit_codes i
using ranked r
where i.id = r.id and r.rn > 1;

alter table public.invit_codes
  add constraint invit_codes_parent_code_unique unique (parent_code);
