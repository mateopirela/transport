-- N2 · The new load form (docs/plan-ola-n.md). The enum value, in its own
-- migration (G.0.1: a new value cannot be used in the transaction that adds it).
--   * coverage_confirmation_pending: Logística has a policy to check before a
--     trip leaves (20270105000100_client_load.sql).
alter type public.notification_type add value if not exists 'coverage_confirmation_pending';
