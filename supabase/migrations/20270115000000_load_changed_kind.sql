-- N10 · Two new kinds of notice, alone in their migration: Postgres does not let
-- a value of an enum be used in the transaction that adds it.
--   * brokered_load_changed: the client corrected a load Logística has (Logística
--     and the admins; never an amount).
--   * load_changed: the client changed a load and the carrier's offer was closed
--     (the staff of that carrier; only the route).
-- Both are used in 20270115000100_correct_load.sql.
alter type public.notification_type add value if not exists 'brokered_load_changed';
alter type public.notification_type add value if not exists 'load_changed';
