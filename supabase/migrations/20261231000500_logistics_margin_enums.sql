-- L5 · Margen mínimo y aprobaciones (docs/plan-logistica.md). The enum values,
-- in their own migration (a new value cannot be used in the transaction that
-- adds it).
--   * notification_type 'margin_approval_requested': told to the principal of
--     Logística when an employee accepts an offer that leaves the margin below
--     the minimum.
--   * notification_type 'margin_approval_decided': told to that employee with
--     the principal's answer.
alter type public.notification_type add value if not exists 'margin_approval_requested';
alter type public.notification_type add value if not exists 'margin_approval_decided';
