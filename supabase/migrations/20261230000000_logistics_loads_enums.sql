-- L4 · Cargas: operación (docs/plan-logistica.md). The enum values, in their
-- own migration (G.0.1: a new value cannot be used in the transaction that adds
-- it).
--   * brokered_quote_status 'rejected': the client turned down the price
--     Transport quoted. The load stays a draft and can be quoted again.
--   * notification_type 'brokered_quote_rejected': told to Logística (the
--     principal and the employees with loads.view) and the admins, with the
--     client's reason. Copy and routes: packages/shared/src/copy/notifications.ts.
alter type public.brokered_quote_status add value if not exists 'rejected';
alter type public.notification_type add value if not exists 'brokered_quote_rejected';
