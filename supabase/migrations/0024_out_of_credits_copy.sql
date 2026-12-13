-- 0024_out_of_credits_copy.sql
--
-- Natural Darja for the zero-credit message: no "بلا حدود" promise, and the
-- two real options (top-up packs or a Pro / Studio Pro plan) point to
-- sahbi.tn/tarifs. Product copy stored in bot_config, so a data update.
--
-- Idempotent: running it twice stores the same text.

update public.bot_config
  set value = to_jsonb($copy$الرصيد متاعك كمّل يا صاحبي (0 نقطة). باش تكمّل: اشحن نقاط من sahbi.tn/tarifs، ولا بدّل لباقة Pro ولا Studio Pro. أنا هنا كي ترجع 😎$copy$::text),
      updated_at = now()
  where key = 'copy.out_of_credits';
