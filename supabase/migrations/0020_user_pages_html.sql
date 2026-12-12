-- Keep the published HTML so a page can be edited in place later.
-- The KV copy stays the source served to users; this column is the bot's
-- working copy, readable only by the service role.

alter table public.user_pages add column if not exists html text;
alter table public.user_pages add column if not exists base_url text;

comment on column public.user_pages.html is
  'Last published HTML of this page (service role only), used to edit it in place.';
comment on column public.user_pages.base_url is
  'Host that stored the page (my.sahbi.tn/cloud or agent.sahbi.tn/cloud).';
